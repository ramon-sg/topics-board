/** @file The page, from the data to HTML. Everything here is pure and escapes through `html`. */
import type { BoardConcession, BoardStub, Card } from "../src/board.js";
import { html, withCode, type Html } from "./html.js";
import { renderRepo } from "./repos.js";
import {
  cardsOf,
  closableKeys,
  FILTERS,
  filterOf,
  listedCards,
  isFirstRead,
  sectionCards,
  splitGroups,
  TABS,
  tallyOf,
  type Tab,
  type View,
} from "./state.js";
import { texts } from "./texts.js";
import { button, renderTicket, shortRepo, statusOf } from "./topic.js";

/** The arrow of what opens a sheet to choose. */
const ARROW = html`<svg viewBox="0 0 24 24" aria-hidden="true">
  <path d="m6 9 6 6 6-6" />
</svg>`;

/** How many things half done are shown at first. */
const FIRST_HALVES = 3;

/** How many groups fit on the Mac beside the one for all, before the rest go in a sheet. */
const MOST_GROUPS = 7;

/** Something in a list that keeps its place on the page while it does not change. */
export interface Item {
  key: string;
  style: string;
  content: Html;
}

/**
 * A time of the day.
 * @param moment - When, as the data writes it or in milliseconds.
 * @returns The hour and the minutes, where the page is seen.
 */
export function clock(moment: string | number): string {
  return new Date(moment).toLocaleTimeString("es", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * How much of some topics is done and being done, as a bar.
 * @param done - How many are done.
 * @param going - How many are being worked on.
 * @param total - How many there are.
 * @returns It: its widths are attributes, since the page allows no styles in the HTML.
 */
function renderBar(done: number, going: number, total: number): Html {
  /**
   * The part of the bar some topics take.
   * @param count - How many.
   * @returns It.
   */
  const part = (count: number): string =>
    `${total === 0 ? 0 : (count / total) * 100}%`;

  return html`<svg class="bar" aria-hidden="true">
    <rect class="did" width="${part(done)}" height="100%"></rect>
    <rect
      class="doing"
      x="${part(done)}"
      width="${part(going)}"
      height="100%"
    ></rect>
  </svg>`;
}

/**
 * How far a group is.
 * @param title - Its name.
 * @param cards - Its topics.
 * @returns It.
 */
function renderProgress(title: string, cards: Card[]): Html {
  const { progress, going, waiting } = texts.groups;
  const tally = tallyOf(cards);
  const said = [progress(tally.done, tally.total), going(tally.going)];
  if (tally.yours > 0) said.push(waiting(tally.yours));

  return html`<strong>${title}</strong
    >${renderBar(tally.done, tally.going, tally.total)}<span
      >${said.join(", ")}</span
    >`;
}

/**
 * The button that chooses a group.
 * @param view - What the page shows.
 * @param group - Which one.
 * @param group.key - Its key; null for all of them.
 * @param group.title - Its name.
 * @returns It.
 */
export function renderGroupCard(
  view: View,
  group: { key: string | null; title: string },
): Html {
  const { key, title } = group;
  const cards = cardsOf({ board: view.board, group: key });

  return html`<button
    type="button"
    class="g"
    data-do="group"
    data-on="${key}"
    aria-pressed="${String(view.group === key)}"
  >
    ${renderProgress(title, cards)}
  </button>`;
}

/**
 * Where the group is chosen: one button on the phone, a card for each one on the Mac.
 * @param view - What the page shows.
 * @returns It; nothing without groups.
 */
export function renderGroups(view: View): Html {
  const { groups } = view.board;
  if (groups.length === 0) return html``;
  const { all, more, moreFinished } = texts.groups;
  const chosen = groups.find(({ key }) => key === view.group);
  const { active, finished } = splitGroups(view.board);
  const isLong = active.length > MOST_GROUPS;
  const first = isLong ? active.slice(0, MOST_GROUPS - 1) : active;
  const shown =
    chosen === undefined || first.includes(chosen) ? first : [chosen, ...first];

  return html`<button
      type="button"
      class="g pick"
      data-do="groups"
      aria-haspopup="dialog"
    >
      ${renderProgress(chosen?.title ?? all, cardsOf(view))}${ARROW}
    </button>
    ${[{ key: null, title: all }, ...shown].map((group) => renderGroupCard(view, group))}
    ${(isLong || finished.length > 0) && html`<button type="button" class="g rest" data-do="groups" data-on="rest" aria-haspopup="dialog">${isLong ? more(groups.length) : moreFinished(finished.length)}</button>`}`;
}

/**
 * The title of the page and how many slots are left.
 * @param view - What the page shows.
 * @returns It.
 */
export function renderTop(view: View): Html {
  const { waiting, nothing, slots, loading } = texts.top;
  const { used, total } = view.board.slots;
  const { length } = sectionCards(view, "yours");

  const none = isFirstRead(view) ? loading : nothing;

  return html`${renderRepo(view.repo)}
    <h1>${length === 0 ? none : waiting(length)}</h1>
    <p>${slots(used, total)}</p>`;
}

/** Why the panel does not answer, if it said it. */
export interface Trouble {
  reason: string | null;
}

/**
 * That the panel does not answer.
 * @param trouble - Why; null if it does.
 * @param seenAt - When it last did, in milliseconds; null if it never did.
 * @returns It, with a button to try again; nothing if it answers.
 */
export function renderOffline(
  trouble: Trouble | null,
  seenAt: number | null,
): Html {
  if (trouble === null) return html``;
  const { title, since, help, retry, failed } = texts.offline;
  const { reason } = trouble;

  return html`<div class="notice">
    <h2>${reason === null ? title : failed}</h2>
    <p>
      ${reason === null ? help : withCode(reason)}${seenAt !== null && ` ${since(clock(seenAt))}`}
    </p>
    ${button(retry, { does: "retry", style: "small" })}
  </div>`;
}

/**
 * What could not be read, and what to do about it.
 * @param view - What the page shows.
 * @returns It; nothing if everything was read.
 */
export function renderNotices(view: View): Html {
  const { stale, settings } = texts.problems;
  const { problems, repos, settingsProblem } = view.board;
  const lost = problems.filter((problem) => problem.unread);

  /**
   * From when is what is shown of a repo.
   * @param name - The repo.
   * @returns It in words; empty if nothing of it is shown.
   */
  const since = (name: string): string => {
    const known = repos.find(({ repo, stale: old }) => repo === name && old);

    return known?.readAt ? ` ${stale(clock(known.readAt))}` : "";
  };

  return html`${
    settingsProblem !== null &&
    html`<div class="notice">
      <h2>${settings}</h2>
      <p>${withCode(settingsProblem)}</p>
    </div>`
  }
  ${
    lost.length > 0 &&
    html`<div class="notice">
      ${lost.map(({ repo, text }) => html`<p>${withCode(text)}${since(repo)}</p>`)}
    </div>`
  }`;
}

/**
 * What goes over a column: the button for its header is apart.
 * @param view - What the page shows.
 * @returns The advice to answer first what waits; nothing if it is not the case.
 */
function waitingFirst(view: View): Item[] {
  const { text, go } = texts.waitingFirst;
  if (!view.board.moreWaitingThanWorking) return [];

  return [
    {
      key: "waiting-first",
      style: "advice",
      content: html`<p>${text}</p>
        ${button(go, { does: "tab", on: "yours", style: "small" })}`,
    },
  ];
}

/**
 * What to say when there is no topic at all.
 * @param view - What the page shows.
 * @returns How to have some, or that they could not be read.
 */
function emptyText(view: View): string {
  if (isFirstRead(view)) return texts.top.firstRead;

  return view.board.problems.some(({ unread }) => unread)
    ? texts.unreadTopics
    : texts.noTopics;
}

/**
 * The tickets of a section.
 * @param view - What the page shows.
 * @param section - Which one.
 * @returns Them, or what to say if there are none.
 */
export function renderColumn(
  view: View,
  section: Exclude<Tab, "topics">,
): Item[] {
  const cards = sectionCards(view, section);
  if (cards.length === 0) {
    const text =
      view.board.cards.length === 0
        ? emptyText(view)
        : texts.sections[section].empty;

    return [{ key: "empty", style: "empty", content: html`${text}` }];
  }

  return [
    ...(section === "next" ? waitingFirst(view) : []),
    ...cards.map((card) => ({
      key: card.key,
      style: "tk",
      content: renderTicket(card, view),
    })),
  ];
}

/**
 * The button that closes every topic left to close.
 * @param view - What the page shows.
 * @returns It; nothing for less than two.
 */
export function renderCloseMany(view: View): Html {
  const { length } = closableKeys(view);
  if (length < 2) return html``;

  return button(texts.actions.closeMany(length), {
    does: "close-many",
    style: "warm small",
    disabled: view.offline,
  });
}

/**
 * What a group is for and what to do in doubt.
 * @param view - What the page shows.
 * @returns It for the chosen group, or for the only one; nothing with several.
 */
export function renderPlans(view: View): Html {
  const { groups } = view.board;
  const chosen = groups.filter(({ key }) => key === view.group);
  const shown = groups.length === 1 ? groups : chosen;
  const said = texts.groups;

  return html`${shown.map(({ title, goal, outOfScope, repo, guidelines }) => {
    const rules = [
      [said.prioritize, guidelines.prioritize],
      [said.neverConcede, guidelines.neverConcede],
      [said.stopAndAsk, guidelines.stopAndAsk],
      [said.sources, guidelines.sources],
      [said.outOfScope, outOfScope],
    ].filter(([, text]) => text !== "");

    return html`<div class="plan">
      <div>
        <h3>${title}</h3>
        ${goal !== "" && html`<p>${withCode(goal)}</p>`}
        <p>${said.storedIn} <b>${shortRepo(repo)}</b></p>
      </div>
      ${
        rules.length > 0 &&
        html`<div>
          <h4>${said.inDoubt}</h4>
          <dl>
            ${rules.map(
              ([name, text]) =>
                html`<div>
                  <dt>${name}</dt>
                  <dd>${withCode(text ?? "")}</dd>
                </div>`,
            )}
          </dl>
        </div>`
      }
    </div>`;
  })}`;
}

/**
 * When something half done is taken up again.
 * @param revisit - What its file says.
 * @returns It, in words.
 */
export function revisitText(revisit: BoardConcession["revisit"]): string {
  const { byTopic, byDate, bySignal } = texts.halves;
  switch (revisit.kind) {
    case "topic":
      return byTopic(revisit.topic.title);
    case "date": {
      const date = new Date(revisit.date);
      if (Number.isNaN(date.getTime())) return byDate(revisit.date);

      return byDate(
        date.toLocaleDateString("es", {
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }),
      );
    }

    default:
      return bySignal(revisit.text);
  }
}

/**
 * The row of a concession.
 * @param concession - It.
 * @returns It, which opens its sheet.
 */
function concessionRow(concession: BoardConcession): Html {
  const { due, open } = texts.halves;
  const { key, title, revisit } = concession;

  return html`<li>
    <button type="button" class="row" data-do="half" data-on="${key}">
      <b>${title}</b><small>${withCode(revisitText(revisit))}</small
      ><em class="${concession.due && "hot"}"
        >${concession.due ? due : open}</em
      >
    </button>
  </li>`;
}

/**
 * The row of something invented that is not connected.
 * @param stub - It.
 * @returns It.
 */
function stubRow(stub: BoardStub): Html {
  const { stub: label, stubTitle } = texts.halves;
  const { consumer, provider, repo, path } = stub;

  return html`<li>
    <div class="row">
      <b>${stubTitle(consumer.title, provider.title)}</b
      ><small>${shortRepo(repo)}, <code>${path}</code></small
      ><em>${label}</em>
    </div>
  </li>`;
}

/**
 * What was left half done in the chosen group.
 * @param view - What the page shows.
 * @returns It, the overdue first; nothing if there is none.
 */
export function renderHalves(view: View): Html {
  const { title, hint, more } = texts.halves;
  const { concessions, stubs } = view.board;

  /**
   * Whether something is of the chosen group.
   * @param one - It.
   * @param one.group - The key of its group.
   * @returns True if so, and always without one.
   */
  const isShown = (one: { group: string | null }): boolean =>
    view.group === null || one.group === view.group;

  const rows = [
    ...concessions.filter(isShown).map(concessionRow),
    ...stubs.filter(isShown).map(stubRow),
  ];

  if (rows.length === 0) return html``;
  const isCut = !view.allHalves && rows.length > FIRST_HALVES;

  return html`<header>
      <h2 tabindex="-1">${title}</h2>
      ${isCut && button(more(rows.length), { does: "all-halves", style: "plain small" })}
    </header>
    <p class="hint">${hint}</p>
    <ul class="list">
      ${isCut ? rows.slice(0, FIRST_HALVES) : rows}
    </ul>`;
}

/**
 * What the list says under the name of a topic.
 * @param card - The topic.
 * @returns What it waits for, or its issue and PR.
 */
function rowDetail(card: Card): string {
  const { list, steps } = texts;
  const { waitingFor, issue, prs } = card;
  if (card.section === "blocked" && waitingFor.length > 0) {
    return list.waitsFor + waitingFor.map(({ title }) => title).join(", ");
  }

  if (issue === null) return list.noIssue;

  return [
    steps.issue(issue.number),
    ...prs.map(({ number }) => steps.pr(number)),
  ].join(", ");
}

/**
 * Every topic, with the buttons to show only some.
 * @param view - What the page shows.
 * @returns It.
 */
export function renderList(view: View): Html {
  const { filters, sections } = texts;
  if (view.board.cards.length === 0) {
    return html`<p class="empty">${emptyText(view)}</p>`;
  }

  const cards = cardsOf(view);
  const listed = listedCards(view);
  const hasRepos = new Set(view.board.cards.map(({ repo }) => repo)).size > 1;

  return html`<div class="chips" role="group" aria-label="${filters.label}">
      ${FILTERS.map((filter) => {
        const { length } = cards.filter(
          (card) => filter === "all" || filterOf(card) === filter,
        );

        return html`<button
          type="button"
          data-do="filter"
          data-on="${filter}"
          aria-pressed="${String(view.filter === filter)}"
        >
          ${filters[filter]} ${length}
        </button>`;
      })}
    </div>
    ${
      listed.length === 0
        ? html`<p class="empty">${sections.topics.empty}</p>`
        : html`<ul class="list wide">
            ${listed.map((card) => {
              const { short, tone } = statusOf(card, view);

              return html`<li>
                <button
                  type="button"
                  class="row"
                  data-do="see"
                  data-on="${card.key}"
                >
                  <b>${card.title}</b
                  ><small
                    >${rowDetail(card)}${hasRepos && `, ${shortRepo(card.repo)}`}</small
                  ><em class="${tone}">${short}</em>
                </button>
              </li>`;
            })}
          </ul>`
    }`;
}

/**
 * What to look at in the repos that were read.
 * @param view - What the page shows.
 * @returns It; nothing if there is nothing.
 */
export function renderWarnings(view: View): Html {
  const { warnings } = texts.problems;
  const all = view.board.problems.filter(({ unread }) => !unread);
  if (all.length === 0) return html``;

  return html`<header><h2 tabindex="-1">${warnings}</h2></header>
    <ul class="warnings">
      ${all.map(({ repo, text }) => html`<li><b>${repo}</b><br />${withCode(text)}</li>`)}
    </ul>`;
}

/**
 * The bar of the phone.
 * @param view - What the page shows.
 * @param current - The section that is seen.
 * @returns It.
 */
export function renderNav(view: View, current: Tab): Html {
  const { sections } = texts;

  return html`${TABS.map((tab) => {
    const { length } =
      tab === "topics" ? cardsOf(view) : sectionCards(view, tab);

    const label = tab === "topics" ? sections.topics.nav : sections[tab].title;

    return html`<button
      type="button"
      data-do="tab"
      data-on="${tab}"
      ${tab === current && html` aria-current="page"`}
    >
      <b>${length}</b>${label}
    </button>`;
  })}`;
}
