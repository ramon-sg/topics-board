/** @file What opens over the page: a topic, closing, what is half done, groups and settings. */
import type { Card, TopicRef } from "../src/board.js";
import type { Decision, Decisions } from "../src/decisions.js";
import { html, link, withCode, type Html, type Value } from "./html.js";
import { renderGroupCard, revisitText } from "./render.js";
import { renderRepoLinks } from "./repos.js";
import {
  confirmableKeys,
  countClosings,
  splitDecisions,
  splitGroups,
  stillToClose,
  type Closing,
  type Closings,
  type Load,
  type Preview,
  type Sheet,
  type View,
} from "./state.js";
import { texts } from "./texts.js";
import {
  button,
  capitalized,
  renderActions,
  renderFailure,
  renderStatus,
  renderSteps,
} from "./topic.js";

/** The most topics that can be worked on at once; the server has the same limit. */
export const MAX_SLOTS = 20;

/** How many of the topics that wait for one are named. */
const MOST_NAMED = 6;

/** Where a PR or an issue of a repo is, without its number. */
const GITHUB = "https://github.com";

/**
 * A sheet with its title and the button that closes it.
 * @param title - Its title.
 * @param body - What it has.
 * @returns It.
 */
function sheet(title: string, ...body: Value[]): Html {
  return html`<header>
      <h2 id="sheet-title" tabindex="-1" autofocus>${title}</h2>
      <button
        type="button"
        class="x"
        data-do="close-sheet"
        aria-label="${texts.sheet.close}"
      >
        ✕
      </button>
    </header>
    ${body}`;
}

/**
 * Some terms and what they are.
 * @param entries - Them. Those without anything are left out.
 * @returns The list.
 */
function terms(entries: Array<[string, Value]>): Html {
  return html`<dl>
    ${entries
      .filter(([, value]) => value !== null && html`${value}`.text !== "")
      .map(
        ([name, value]) =>
          html`<div>
            <dt>${name}</dt>
            <dd>${value}</dd>
          </div>`,
      )}
  </dl>`;
}

/**
 * Names some topics.
 * @param refs - Them.
 * @param more - What goes after.
 * @returns One line for each; null without any.
 */
function names(refs: readonly TopicRef[], more = ""): Html | null {
  if (refs.length === 0 && more === "") return null;
  const lines = [...refs.map(({ title }) => title), more].filter(Boolean);

  return html`<ul>
    ${lines.map((line) => html`<li>${line}</li>`)}
  </ul>`;
}

/**
 * A decision.
 * @param decision - It.
 * @returns It, with what it risks, what was discarded and who took it.
 */
function renderDecision(decision: Decision): Html {
  const { danger, discarded, decidedBy, source } = texts.sheet;
  const { title, text, risk } = decision;

  return html`<b>${title}</b
    >${text !== "" && html`<p>${withCode(text)}</p>`}${terms([
      [danger, risk ? withCode(risk) : null],
      [discarded, decision.discarded ? withCode(decision.discarded) : null],
      [decidedBy, decision.decidedBy],
      [source, withCode(decision.source)],
    ])}`;
}

/**
 * The decisions of a topic.
 * @param decisions - Them, or how reading them goes.
 * @param key - The key of the topic.
 * @param offline - Whether they cannot be asked for again.
 * @returns Those that risk something, and then the rest.
 */
function renderDecisions(
  decisions: Load<Decisions>,
  key: string,
  offline: boolean,
): Html {
  const said = texts.sheet;
  if (decisions.state === "loading") {
    return html`<p class="wait">${said.loading}</p>`;
  }

  if (decisions.state === "failed") {
    return html`<div class="dec">
      <p>${withCode(decisions.text)}</p>
      ${button(said.retry, { does: "decisions", on: key, style: "small", disabled: offline })}
    </div>`;
  }

  const { risky, others } = splitDecisions(decisions.value.decisions);
  if (risky.length + others.length === 0) {
    return html`<p class="wait">${said.noDecisions}</p>`;
  }

  return html`${risky.map(
    (one) =>
      html`<div class="dec risk">
        <h3>${said.risk}</h3>
        ${renderDecision(one)}
      </div>`,
  )}
  ${
    others.length > 0 &&
    html`<div class="others">
      <h3>${risky.length > 0 ? said.others : said.decisions}</h3>
      <ol>
        ${others.map((one) => html`<li>${renderDecision(one)}</li>`)}
      </ol>
    </div>`
  }`;
}

/**
 * What waits for a topic.
 * @param card - The topic.
 * @param view - What the page shows.
 * @returns Those that wait for it directly, and how many others; null without any.
 */
function renderUnblocks(card: Card, view: View): Html | null {
  if (card.unblocks === 0) return null;
  const direct = view.board.cards
    .filter(({ waitingFor }) => waitingFor.some(({ key }) => key === card.key))
    .slice(0, MOST_NAMED);

  const rest = card.unblocks - direct.length;
  if (direct.length === 0) return html`${texts.unblocks(card.unblocks)}`;

  return names(direct, rest > 0 ? texts.sheet.others2(rest) : "");
}

/**
 * The sheet of a topic.
 * @param card - The topic; undefined if it left the board.
 * @param decisions - Its decisions; null if they are not asked for.
 * @param view - What the page shows.
 * @returns It.
 */
function renderTopic(
  card: Card | undefined,
  decisions: Load<Decisions> | null,
  view: View,
): Html {
  const said = texts.sheet;
  if (card === undefined) return sheet(said.gone);
  const { issue, prs, repo, id } = card;
  const group = view.board.groups.find(({ key }) => key === card.group);
  const links = [
    issue && link(issue.url, texts.steps.issue(issue.number)),
    ...prs.map(({ url, number }) => link(url, texts.steps.pr(number))),
  ].filter((one) => one !== null);

  const actions = renderActions(card, view, "sheet-title");

  return sheet(
    card.title,
    html`<div class="how">
      ${renderStatus(card, view)}${renderSteps(card)}
    </div>`,
    renderFailure(card, view),
    card.summary !== "" && html`<p>${withCode(capitalized(card.summary))}</p>`,
    decisions !== null && renderDecisions(decisions, card.key, view.offline),
    terms([
      [said.doneWhen, withCode(capitalized(card.doneWhen))],
      [said.waitsFor, names(card.waitingFor)],
      [said.unblocks, renderUnblocks(card, view)],
      [
        said.github,
        links.length === 0
          ? null
          : html`<ul>
              ${links.map((one) => html`<li>${one}</li>`)}
            </ul>`,
      ],
      [said.group, group?.title ?? null],
      [said.where, html`${repo}, <code>${id}</code>`],
    ]),
    actions.length > 0 && html`<div class="acts stay">${actions}</div>`,
  );
}

/**
 * What closing a topic would delete.
 * @param preview - What the server said.
 * @returns It.
 */
function renderPreview(preview: Load<Preview> | undefined): Html {
  const said = texts.close;
  if (preview === undefined || preview.state === "loading") {
    return html`<p class="wait">${said.looking}</p>`;
  }

  if (preview.state === "failed") {
    return html`<p class="fail">${said.unknown} ${preview.text}</p>`;
  }

  const { ignored, more } = preview.value;
  if (ignored.length === 0) return html`<p class="wait">${said.noFiles}</p>`;

  return html`<p>${said.files}</p>
    <ul class="files">
      ${ignored.map((path) => html`<li><code>${path}</code></li>`)}${more > 0 && html`<li>${said.more(more)}</li>`}
    </ul>`;
}

/**
 * How the closing of a topic goes.
 * @param closing - It.
 * @returns It in words, and why if it was not closed.
 */
function renderClosing(closing: Closing | undefined): Html {
  const said = texts.close;
  switch (closing?.state) {
    case "closing":
      return html`<p class="st calm going">${said.closing}</p>`;
    case "closed":
      return html`<p class="st good">${closing.text || said.closed}</p>`;
    case "kept":
      return html`<p class="st hot">${said.kept}</p>
        <p class="wait">${closing.text}</p>`;
    case "unknown":
      return html`<p class="st warm">${said.lost}</p>
        <p class="wait">${said.lostHelp}</p>`;
    case "open":
      return html`<p class="st hot">${said.open}</p>`;
    case "skipped":
      return html`<p class="st quiet">${said.skipped}</p>`;
    default:
      return html`<p class="st quiet">${said.waiting}</p>`;
  }
}

/**
 * The question before closing, and then the result of each topic.
 * @param closings - What is closed.
 * @param view - What the page shows.
 * @returns It.
 */
function renderCloseSheet(closings: Closings, view: View): Html {
  const { keys, titles, previews, results } = closings;
  const { sheet: common, close: said } = texts;

  /**
   * The list of topics.
   * @param detail - What goes under each one.
   * @returns It.
   */
  const list = (detail: (key: string) => Html): Html =>
    html`<ul class="closing">
      ${keys.map((key) => html`<li><b>${titles.get(key) ?? key}</b>${detail(key)}</li>`)}
    </ul>`;

  if (results !== null) {
    const { left } = countClosings(closings);

    return sheet(
      said.results,
      list((key) => renderClosing(results.get(key))),
      left > 0 && html`<p class="wait">${said.keepGoing}</p>`,
      html`<div class="acts stay">
        ${button(left > 0 ? common.back : common.done, { does: "close-sheet", on: "end" })}
      </div>`,
    );
  }

  const left = new Set(stillToClose(closings, view));
  const known = new Set(view.board.cards.map(({ key }) => key));

  /**
   * What is said of a topic that can no longer be closed.
   * @param key - Its key.
   * @returns It.
   */
  const renderGone = (key: string): Html =>
    html`<p class="fail">${known.has(key) ? said.notNow : common.gone}</p>`;

  return sheet(
    said.title(keys.length),
    list((key) =>
      left.has(key) ? renderPreview(previews.get(key)) : renderGone(key),
    ),
    html`<p>${said.explain}</p>`,
    html`<div class="acts stay">
      ${button(said.confirm(left.size), { does: "confirm-close", style: "warm", disabled: confirmableKeys(closings, view).length === 0 })}${button(common.back, { does: "close-sheet", on: "back" })}
    </div>`,
  );
}

/**
 * The sheet of something half done.
 * @param key - Its key.
 * @param view - What the page shows.
 * @returns It.
 */
function renderHalf(key: string, view: View): Html {
  const said = texts.halves;
  const one = view.board.concessions.find((each) => each.key === key);
  if (one === undefined) return sheet(said.gone);
  const { repo, issue, pr, topic, revisit, due } = one;
  const { steps, sheet: common } = texts;
  const links = [
    issue !== null &&
      link(`${GITHUB}/${repo}/issues/${issue}`, steps.issue(issue)),
    pr !== null && link(`${GITHUB}/${repo}/pull/${pr}`, steps.pr(pr)),
  ].filter((each) => each !== false);

  return sheet(
    one.title,
    html`<p class="st ${due ? "hot" : "quiet"}">
      ${due ? said.due : said.open}
    </p>`,
    terms([
      [said.today, one.today],
      [said.complete, one.complete],
      [said.meanwhile, one.meanwhile],
      [said.revisit, revisitText(revisit)],
      [said.why, revisit.reason],
      [said.topic, topic.title],
      [said.where, repo],
      [
        common.github,
        links.length === 0
          ? null
          : html`<ul>
              ${links.map((each) => html`<li>${each}</li>`)}
            </ul>`,
      ],
    ]),
  );
}

/**
 * Where a group is chosen on the phone, and any of many on the Mac.
 * @param view - What the page shows.
 * @returns It, the finished ones apart.
 */
function renderGroupSheet(view: View): Html {
  const { all, pick, finished: title } = texts.groups;
  const { active, finished } = splitGroups(view.board);

  return sheet(
    pick,
    html`<div class="gs all">
      ${[{ key: null, title: all }, ...active].map((group) => renderGroupCard(view, group))}
    </div>`,
    finished.length > 0 &&
      html`<h3>${title}</h3>
        <div class="gs all">
          ${finished.map((group) => renderGroupCard(view, group))}
        </div>`,
  );
}

/**
 * The link for the phone, or how to have one.
 * @param address - It.
 * @returns It.
 */
function renderPhone(address: string | null): Html {
  const said = texts.settings;

  return html`<div class="fld">
    <h3>${said.phone}</h3>
    ${
      address
        ? html`<p class="url" id="phone-link">${address}</p>
            <div class="acts">${button(said.copy, { does: "copy" })}</div>
            <p>${said.phoneHelp}</p>`
        : html`<p>${said.noLink}</p>
            <p class="url"><code>${said.linkCommand}</code></p>`
    }
  </div>`;
}

/**
 * What can be changed of the panel, and what only is told.
 * @param slots - How many topics at once, as the person is choosing it.
 * @param view - What the page shows.
 * @returns It.
 */
function renderSettings(slots: number, view: View): Html {
  const said = texts.settings;
  const { board, offline } = view;
  const { terminal } = board.settings;

  /**
   * A button that changes how many topics at once.
   * @param by - How much.
   * @returns It.
   */
  const stepper = (by: 1 | -1): Html => {
    const isEnd = by === 1 ? slots >= MAX_SLOTS : slots <= 1;

    return html`<button
      type="button"
      data-do="slots"
      data-on="${by}"
      aria-label="${by === 1 ? said.more : said.less}"
      ${(offline || isEnd) && html` aria-disabled="true"`}
    >
      ${by === 1 ? "+" : "−"}
    </button>`;
  };

  return sheet(
    said.title,
    html`<div class="fld">
      <h3>${said.slots}</h3>
      <div class="step">${stepper(-1)}<b>${slots}</b>${stepper(1)}</div>
      <p>${said.slotsHelp}</p>
    </div>`,
    renderPhone(board.link),
    html`<div class="fld">
      <h3>${said.terminal}</h3>
      <div class="opt" role="group" aria-label="${said.terminal}">
        ${(["auto", "cmux", "default"] as const).map((one) => html`<button type="button" data-do="terminal" data-on="${one}" aria-pressed="${String(one === terminal)}" ${offline && html` aria-disabled="true"`}>${said.terminals[one]}</button>`)}
      </div>
      <p>${said.terminalHelp}</p>
    </div>`,
    html`<div class="fld">
      <h3>${said.permissions}</h3>
      ${
        board.repos.length === 0
          ? html`<p>
              ${view.repos.length === 0 ? said.noRepos : said.badRepo}
            </p>`
          : html`<ul class="modes">
              ${board.repos.map(({ repo, permissions }) => html`<li><b>${repo}</b><span class="${permissions}">${said.modes[permissions]}</span></li>`)}
            </ul>`
      }
      <p>${said.permissionsHelp}</p>
      <p>${withCode(said.permissionsHow)}</p>
    </div>`,
    html`<div class="fld"><p>${withCode(said.stored)}</p></div>`,
  );
}

/**
 * What is open over the page.
 * @param open - It.
 * @param view - What the page shows.
 * @returns It.
 */
export function renderSheet(open: Sheet, view: View): Html {
  switch (open.kind) {
    case "topic": {
      const card = view.board.cards.find(({ key }) => key === open.key);

      return renderTopic(card, open.decisions, view);
    }

    case "close":
      return renderCloseSheet(open.closings, view);
    case "half":
      return renderHalf(open.key, view);
    case "repos":
      return sheet(
        texts.repos.pick,
        html`<div class="gs all">${renderRepoLinks(view)}</div>`,
      );
    case "groups":
      return renderGroupSheet(view);
    default:
      return renderSettings(open.slots, view);
  }
}
