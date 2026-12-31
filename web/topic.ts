/** @file The pieces that say how a topic is: in its ticket, in the list and in its sheet. */
import type { Card, CardPr } from "../src/board.js";
import { html, link, safeLink, withCode, type Html } from "./html.js";
import { agoOf, canResume, type Action, type View } from "./state.js";
import { texts } from "./texts.js";

/** The color of the state of a topic; its class in the styles. */
type Tone = "hot" | "warm" | "calm" | "quiet";

/** How a topic is, in words. */
export interface Status {
  text: string;
  /** For the list. */
  short: string;
  tone: Tone;
}

/** What a button does, and with what. */
interface ButtonOptions {
  /** What the page does when it is pressed. */
  does: string;
  /** With what: the key of a topic, mostly. */
  on?: string;
  style?: string;
  disabled?: boolean;
  /** The id of what says which topic it is for. */
  about?: string;
}

/**
 * The id of the title of a ticket.
 * @param key - The key of its topic.
 * @returns It.
 */
function titleIdOf(key: string): string {
  return `about-${key}`;
}

/**
 * Writes a text with its first letter in upper case.
 * @param text - Anyone's.
 * @returns It.
 */
export function capitalized(text: string): string {
  const [first = ""] = text;

  return first.toLocaleUpperCase("es") + text.slice(first.length);
}

/**
 * The name of a repo without its owner.
 * @param repo - `owner/name`.
 * @returns The name.
 */
export function shortRepo(repo: string): string {
  return repo.split("/").at(-1) ?? repo;
}

/**
 * A button. One that cannot be used keeps the focus, so it is not lost while something is
 * being done.
 * @param label - What it says.
 * @param options - What it does.
 * @returns It.
 * @example button("Empezar", { does: "start", on: card.key })
 */
export function button(label: string, options: ButtonOptions): Html {
  const { does, on = "", style = "", disabled = false, about } = options;

  return html`<button
    type="button"
    class="b ${style}"
    data-do="${does}"
    data-on="${on}"
    ${disabled && html` aria-disabled="true"`}
    ${about !== undefined && html` aria-describedby="${about}"`}
  >
    ${label}
  </button>`;
}

/**
 * How a topic that waits for the person is.
 * @param card - The topic.
 * @param ago - How long ago it changed, with a comma before.
 * @returns It.
 */
function yoursStatus(card: Card, ago: string): Status {
  const { status, short } = texts;
  switch (card.reason) {
    case "ready":
      return { text: status.ready(ago), short: short.ready, tone: "hot" };
    case "blocked":
      return { text: status.stopped(ago), short: short.stopped, tone: "hot" };
    case "session-waiting":
      return {
        text: status.sessionWaiting,
        short: short.sessionWaiting,
        tone: "hot",
      };
    case "to-close":
      return {
        text: status.toClose(ago.replace(",", "")),
        short: short.toClose,
        tone: "warm",
      };
    default:
      return { text: status.human, short: short.human, tone: "warm" };
  }
}

/**
 * How a topic being worked on is.
 * @param card - The topic.
 * @param ago - How long ago it changed, with a comma before.
 * @returns It.
 */
function workingStatus(card: Card, ago: string): Status {
  const { status, short } = texts;
  if (card.starting) {
    return { text: status.starting, short: short.starting, tone: "calm" };
  }

  // NOTE: its PR is open and nobody is on it here: it goes on only if the person resumes it.
  if (canResume(card)) {
    const text = status.paused(ago.replace(",", ""));

    return { text, short: short.paused, tone: "warm" };
  }

  const isMoving = card.prs.length > 0;
  const early = card.session === null ? status.noSession : status.justStarted;

  return {
    text: isMoving ? status.working(ago.replace(",", "")) : early,
    short: short.working,
    tone: "calm",
  };
}

/**
 * What a topic that can be started says.
 * @param card - The topic.
 * @returns It.
 */
function nextText(card: Card): string {
  const { hasSession, untaken, canStart } = texts.status;
  if (card.session !== null) return hasSession;

  return card.issue === null ? canStart : untaken;
}

/**
 * How a topic is.
 * @param card - The topic.
 * @param view - What the page shows.
 * @returns It.
 */
export function statusOf(
  card: Card,
  view: Pick<View, "board" | "now">,
): Status {
  const { status, short } = texts;
  const ago = agoOf(card, view);
  switch (card.section) {
    case "yours":
      return yoursStatus(card, ago);
    case "working":
      return workingStatus(card, ago);
    case "next":
      return {
        text: nextText(card),
        short: short.free,
        tone: "quiet",
      };
    case "blocked": {
      if (card.reason === "unread") {
        return { text: status.unread, short: short.unread, tone: "quiet" };
      }

      const { length } = card.waitingFor;

      return {
        text: length === 0 ? status.blocked : status.waits(length),
        short: short.blocked,
        tone: "quiet",
      };
    }

    default:
      return card.state === "discarded"
        ? { text: status.discarded, short: short.discarded, tone: "quiet" }
        : { text: status.done, short: short.done, tone: "calm" };
  }
}

/** One of the four steps of a topic. */
interface Step {
  name: string;
  state: string;
  /** Whether it is behind, is the one that waits for the person, or is still to come. */
  place: "past" | "now" | "later";
}

/**
 * The PR that says how a topic goes.
 * @param card - The topic.
 * @returns The open one, or the last one; undefined without any.
 */
export function mainPr(card: Card): CardPr | undefined {
  return card.prs.find(({ state }) => state === "OPEN") ?? card.prs.at(-1);
}

/**
 * How far the PRs of a topic are.
 * @param card - The topic.
 * @returns It.
 */
function prStep(card: Card): Step {
  const { steps } = texts;
  const pr = mainPr(card);
  if (pr === undefined) {
    return { name: steps.noPr, state: steps.notOpened, place: "later" };
  }

  const { length } = card.prs;
  const name = length > 1 ? steps.prs(length) : steps.pr(pr.number);
  if (card.steps.merged) {
    return { name, state: steps.accepted, place: "past" };
  }

  const stage = pr.draft ? steps.draft : steps.prOpen;

  return {
    name,
    state: pr.attention === null ? stage : steps.waitsForYou,
    place: "now",
  };
}

/**
 * The step of closing.
 * @param card - The topic.
 * @returns It.
 */
function closeStep(card: Card): Step {
  const { steps } = texts;
  const name = steps.close;
  if (card.reason === "to-close") {
    return { name, state: steps.yours, place: "now" };
  }

  switch (card.steps.closed) {
    case true:
      return { name, state: steps.done, place: "past" };
    case false:
      return { name, state: steps.later, place: "later" };
    default:
      return { name, state: steps.unknown, place: "later" };
  }
}

/**
 * The way of a topic: issue, PR, merge and closing.
 * @param card - The topic.
 * @returns It; nothing without an issue.
 */
export function renderSteps(card: Card): Html {
  const { steps } = texts;
  if (card.issue === null) return html``;
  const { merged } = card.steps;
  const isOver = card.state === "done" || card.state === "discarded";
  const all: Step[] = [
    {
      name: steps.issue(card.issue.number),
      state: isOver ? steps.closed : steps.open,
      place: "past",
    },
    prStep(card),
    {
      name: steps.merge,
      state: merged ? steps.done : steps.pending,
      place: merged ? "past" : "later",
    },
    closeStep(card),
  ];

  return html`<ol class="steps">
    ${all.map(
      ({ name, state, place }) =>
        html`<li class="${place}"><b>${name}</b>${state}</li>`,
    )}
  </ol>`;
}

/**
 * How a button stands out: what waits for the person does, and what goes on does not.
 * @param card - The topic.
 * @param action - What it does.
 * @returns Its class.
 */
function styleOf(card: Card, action: Action): string {
  if (action === "close") return "warm";

  return card.section === "working" ? "" : "main";
}

/**
 * The button that asks the panel to do something with a topic.
 * @param card - The topic.
 * @param view - What the page shows.
 * @param action - What.
 * @param about - The id of its title.
 * @returns It, waiting if it is being done or there is no connection.
 */
function actionButton(
  card: Card,
  view: View,
  action: Action,
  about: string,
): Html {
  const { actions } = texts;
  const { slots } = view.board;
  const isGoing = view.busy.get(card.key) === action;
  const labels = {
    start: [actions.start, actions.starting],
    resume: [actions.resume, actions.resuming],
    close: [actions.close, actions.closing],
  };

  const isFull = action === "start" && slots.used >= slots.total;
  const [idle = "", going = ""] = labels[action];
  const free = isFull ? actions.full : idle;

  return button(isGoing ? going : free, {
    does: action,
    on: card.key,
    style: styleOf(card, action),
    disabled: view.offline || isFull || view.busy.has(card.key),
    about,
  });
}

/**
 * How to go on with the session of a topic.
 * @param card - The topic.
 * @param view - What the page shows.
 * @param about - The id of its title.
 * @returns A link to it, where it is, or a button to open it again; null if none can be.
 */
function sessionAction(card: Card, view: View, about: string): Html | null {
  const { actions } = texts;
  const { session, section } = card;
  if (session !== null) {
    if (safeLink(session.url) === null) {
      return html`<p class="note">${actions.inTerminal}</p>`;
    }

    return section === "yours"
      ? link(session.url, actions.answer, "b main", about)
      : link(session.url, actions.openClaude, "b", about);
  }

  if (card.starting) {
    return button(actions.resuming, {
      does: "resume",
      on: card.key,
      disabled: true,
      about,
    });
  }

  return canResume(card) ? actionButton(card, view, "resume", about) : null;
}

/**
 * What can be done with a topic.
 * @param card - The topic.
 * @param view - What the page shows.
 * @param about - The id of its title.
 * @returns Its buttons; none if there is nothing to do.
 */
export function renderActions(card: Card, view: View, about: string): Html[] {
  if (card.reason === "to-close") {
    return [actionButton(card, view, "close", about)];
  }

  if (card.section === "next" && card.canStart) {
    return [actionButton(card, view, "start", about)];
  }

  if (card.section === "done") return [];
  const session = sessionAction(card, view, about);
  if (session !== null) return [session];
  if (card.needsHuman && card.issue !== null) {
    return [link(card.issue.url, texts.actions.seeIssue, "b main", about)];
  }

  return [];
}

/**
 * Why the last thing asked of a topic was not done.
 * @param card - The topic.
 * @param view - What the page shows.
 * @returns It, or nothing.
 */
export function renderFailure(card: Card, view: View): Html {
  const text = view.failures.get(card.key);

  return text === undefined ? html`` : html`<p class="fail">${text}</p>`;
}

/**
 * The state of a topic with its dot.
 * @param card - The topic.
 * @param view - What the page shows.
 * @returns It.
 */
export function renderStatus(card: Card, view: View): Html {
  const { text, tone } = statusOf(card, view);

  return html`<p class="st ${tone}">${text}</p>`;
}

/**
 * The ticket of a topic.
 * @param card - The topic.
 * @param view - What the page shows.
 * @returns It, with the stub that tears off when it is closed.
 */
export function renderTicket(card: Card, view: View): Html {
  const { actions, inRepo, unblocks, whenDone } = texts;
  const { key, section, unblocks: count } = card;
  const repos = new Set(view.board.cards.map(({ repo }) => repo));
  const about = titleIdOf(key);
  const own = renderActions(card, view, about);
  const hasPr = card.prs.length > 0;
  const more = hasPr ? actions.decisions : actions.details;
  const isDecided = section === "yours" && card.reason !== "to-close";

  return html`<div class="in">
      <h3 id="${about}">
        <button type="button" class="open" data-do="see" data-on="${key}">
          ${card.title}
        </button>
      </h3>
      ${renderStatus(card, view)}
      ${card.summary !== "" && html`<p class="sum">${withCode(capitalized(card.summary))}</p>`}
      ${repos.size > 1 && html`<p class="un">${inRepo} <b>${shortRepo(card.repo)}</b></p>`}
      ${renderSteps(card)}
      ${count > 0 && card.reason !== "to-close" && html`<p class="un"><b>${unblocks(count)}</b> ${whenDone}</p>`}
      ${renderFailure(card, view)}
    </div>
    <div class="stub">
      ${own}${(isDecided || own.length === 0) && button(more, { does: "more", on: key, about })}
    </div>`;
}
