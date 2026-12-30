/**
 * @file What the page shows and what it works out from the data, without touching the page:
 * everything here is pure.
 */
import { nameOfRepo, pathOfRepo, repoAt } from "../src/address.js";
import type { BoardGroup, Card } from "../src/board.js";
import type { Decision, Decisions } from "../src/decisions.js";
import type { State } from "../src/reader.js";
import { texts } from "./texts.js";

/** What the server gives. */
export type PageState = State;

/** The sections with tickets. */
export const COLUMNS = ["yours", "working", "next"] as const;

/** The four sections of the page. */
export const TABS = [...COLUMNS, "topics"] as const;

/** A section of the page. */
export type Tab = (typeof TABS)[number];

/** Which topics the list may show. */
export const FILTERS = ["all", "going", "free", "blocked", "done"] as const;

/** Which topics the list shows. */
export type Filter = (typeof FILTERS)[number];

/** What may be done with a topic. */
export type Action = "start" | "resume" | "close";

/** Something that is asked for when a sheet opens. */
export type Load<T> =
  | { state: "loading" }
  | { state: "ready"; value: T }
  | { state: "failed"; text: string };

/** What closing a topic would delete. */
export interface Preview {
  ignored: string[];
  more: number;
}

/** How the closing of one topic goes. */
export type Closing =
  | {
      /**
       * `unknown` is that the answer never came, `open` that the board told later that it was
       * not closed, and `skipped` that it was not tried after one of those.
       */
      state: "closing" | "unknown" | "open" | "skipped";
    }
  | { state: "closed" | "kept"; text: string };

/** Several topics being closed, or one that is asked about. */
export interface Closings {
  keys: string[];
  /** Kept from the start: a closed topic may leave the board. */
  titles: ReadonlyMap<string, string>;
  previews: ReadonlyMap<string, Load<Preview>>;
  /** Null until the person says yes. */
  results: ReadonlyMap<string, Closing> | null;
}

/** What is open over the page. */
export type Sheet =
  | { kind: "topic"; key: string; decisions: Load<Decisions> | null }
  | { kind: "close"; closings: Closings }
  | { kind: "half"; key: string }
  | { kind: "groups" }
  | { kind: "repos" }
  | { kind: "settings"; slots: number };

/** Something done here that the board does not tell yet. */
export interface Settled {
  action: Action;
  at: number;
}

/** A repo of the panel, to go to it. */
export interface RepoLink {
  repo: string;
  name: string;
  path: string;
  /** How many of its topics wait for the person. */
  yours: number;
}

/** Everything the page is made of. */
export interface View {
  /** Only what is of the repo that is seen. */
  board: PageState;
  /** The repo that is seen; null if there is none. */
  repo: string | null;
  /** All the repos of the panel. */
  repos: RepoLink[];
  /** The time, in milliseconds. */
  now: number;
  /** The key of the chosen group; null for all. */
  group: string | null;
  filter: Filter;
  /** Whether the panel does not answer. */
  offline: boolean;
  /** What is being done with each topic. */
  busy: ReadonlyMap<string, Action>;
  /** Why the last thing asked of each topic was not done. */
  failures: ReadonlyMap<string, string>;
  /** Whether everything half done is shown, or only the first ones. */
  allHalves: boolean;
}

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** How long what was done here is trusted over the board. */
const SETTLED_MS = 20_000;

/** In which order what waits for the person goes. */
const URGENCY: ReadonlyArray<Card["reason"]> = [
  "blocked",
  "session-waiting",
  "ready",
  "unread",
  null,
  "to-close",
];

/** In which order the list goes. */
const PLACES: ReadonlyArray<Card["section"]> = [
  "yours",
  "working",
  "next",
  "blocked",
  "done",
];

/**
 * Says how long ago something was.
 * @param ms - The time since then.
 * @returns It, in words.
 * @example timeAgo(360_000) // "hace 6 min"
 */
export function timeAgo(ms: number): string {
  const { ago } = texts;
  if (ms < MINUTE) return ago.now;
  if (ms < HOUR) return ago.minutes(Math.floor(ms / MINUTE));
  if (ms < DAY) return ago.hours(Math.floor(ms / HOUR));

  return ago.days(Math.floor(ms / DAY));
}

/**
 * How long ago a topic changed: the board says it for when it was made.
 * @param card - The topic.
 * @param view - What the page shows.
 * @returns It in words, with a comma before; empty if it is not known.
 */
export function agoOf(card: Card, view: Pick<View, "board" | "now">): string {
  if (card.ageMs === null) return "";
  const since = Math.max(0, view.now - Date.parse(view.board.readAt));

  return `, ${timeAgo(card.ageMs + since)}`;
}

/**
 * The repos of the panel, also those that could not be read.
 * @param board - What was read.
 * @returns Their names, in the order of the settings.
 */
export function repoNames(
  board: Pick<PageState, "repos" | "problems">,
): string[] {
  const unread = board.problems.filter((problem) => problem.unread);

  return [
    ...new Set([
      ...board.repos.map(({ repo }) => repo),
      ...unread.map(({ repo }) => repo),
    ]),
  ];
}

/**
 * The repos of the panel, to go from one to another.
 * @param board - What was read.
 * @returns Them.
 */
export function repoLinks(board: PageState): RepoLink[] {
  const names = repoNames(board);

  return names.map((repo) => ({
    repo,
    name: nameOfRepo(repo),
    path: pathOfRepo(repo, names),
    yours: board.cards.filter(
      ({ mainRepo, section }) => mainRepo === repo && section === "yours",
    ).length,
  }));
}

/**
 * Where the page goes when it is opened without a repo: to the last one that was seen, or to
 * the first.
 * @param path - The address of the page.
 * @param board - What was read.
 * @param last - The name of the last one.
 * @returns The address; null if it stays.
 */
export function wayOut(
  path: string,
  board: Pick<PageState, "repos" | "problems">,
  last: string | null,
): string | null {
  const names = repoNames(board);
  const [first] = names;
  if (path !== "/" || first === undefined) return null;
  const known = last === null ? undefined : names.find((one) => one === last);

  return pathOfRepo(known ?? first, names);
}

/**
 * The repo of the address of the page.
 * @param path - It.
 * @param board - What was read.
 * @returns Its name; null if it is of none.
 */
export function seenRepo(
  path: string,
  board: Pick<PageState, "repos" | "problems">,
): string | null {
  return repoAt(path, repoNames(board));
}

/**
 * Leaves in a board only what is of a repo. Its topics are those it lists, also the ones that
 * are worked in another repo. The slots are of the whole Mac, so they stay.
 * @param board - What was read.
 * @param repo - Its name.
 * @returns The board of that repo.
 */
export function boardOf(board: PageState, repo: string): PageState {
  const cards = board.cards.filter(({ mainRepo }) => mainRepo === repo);
  const start = `${repo}:`.toLowerCase();

  /**
   * Whether something half done is of the repo: it is there or it is of one of its topics.
   * @param where - The repo that has it.
   * @param keys - The topics it names.
   * @returns True if so.
   */
  const isOwn = (where: string, ...keys: string[]): boolean =>
    where === repo || keys.some((key) => key.toLowerCase().startsWith(start));

  const { link } = board;

  return {
    ...board,
    cards,
    groups: board.groups.filter((group) => group.repo === repo),
    concessions: board.concessions.filter((one) =>
      isOwn(one.repo, one.topic.key),
    ),
    stubs: board.stubs.filter((one) =>
      isOwn(one.repo, one.consumer.key, one.provider.key),
    ),
    problems: board.problems.filter(({ tellIn }) => tellIn.includes(repo)),
    repos: board.repos.filter((one) => one.repo === repo),
    moreWaitingThanWorking:
      cards.filter(({ reason }) => reason === "ready").length >
      cards.filter(({ section }) => section === "working").length,
    link: link && new URL(pathOfRepo(repo, repoNames(board)), link).href,
  };
}

/**
 * The group to show.
 * @param board - What was read.
 * @param saved - The key of the one chosen before.
 * @returns It, or null for all if it no longer exists.
 */
export function chosenGroup(
  board: Pick<PageState, "groups">,
  saved: string | null,
): string | null {
  return board.groups.some(({ key }) => key === saved) ? saved : null;
}

/**
 * The topics of the chosen group.
 * @param view - What the page shows.
 * @returns Them; all without one.
 */
export function cardsOf(view: Pick<View, "board" | "group">): Card[] {
  const { board, group } = view;

  return group === null
    ? board.cards
    : board.cards.filter((card) => card.group === group);
}

/**
 * The topics of a section.
 * @param view - What the page shows.
 * @param section - Which one.
 * @returns Them. Those that wait for the person go from the most urgent to the least.
 */
export function sectionCards(
  view: Pick<View, "board" | "group">,
  section: Card["section"],
): Card[] {
  const cards = cardsOf(view).filter((card) => card.section === section);
  if (section !== "yours") return cards;

  return URGENCY.flatMap((reason) =>
    cards.filter((card) => card.reason === reason),
  );
}

/**
 * The topics that are only left to close.
 * @param view - What the page shows.
 * @returns Their keys, without those being closed.
 */
export function closableKeys(
  view: Pick<View, "board" | "group" | "busy">,
): string[] {
  return cardsOf(view)
    .filter(({ key, reason }) => reason === "to-close" && !view.busy.has(key))
    .map(({ key }) => key);
}

/**
 * Which of the topics that are asked about can still be closed.
 * @param closings - Them.
 * @param view - What the page shows.
 * @returns Their keys, without those that left the board or that something else closed.
 */
export function stillToClose(
  closings: Pick<Closings, "keys">,
  view: Pick<View, "board" | "busy">,
): string[] {
  const closable = new Set(closableKeys({ ...view, group: null }));

  return closings.keys.filter((key) => closable.has(key));
}

/**
 * What the button that closes would close now.
 * @param closings - What is asked about.
 * @param view - What the page shows.
 * @returns Their keys; none while it cannot be used.
 */
export function confirmableKeys(
  closings: Closings,
  view: Pick<View, "board" | "busy" | "offline">,
): string[] {
  const { previews, results } = closings;
  if (results !== null || view.offline) return [];
  const keys = stillToClose(closings, view);
  const isLooking = keys.some(
    (key) => (previews.get(key)?.state ?? "loading") === "loading",
  );

  return isLooking ? [] : keys;
}

/**
 * In which filter of the list a topic is.
 * @param card - The topic.
 * @returns It: each topic is in one.
 */
export function filterOf(card: Card): Exclude<Filter, "all"> {
  const { section, reason, state } = card;
  if (section === "done" || reason === "to-close") return "done";
  if (section === "blocked") return "blocked";
  if (section === "next") return "free";
  const isUntaken = section === "yours" && reason === null && state === "free";

  return isUntaken ? "free" : "going";
}

/**
 * The topics of the list.
 * @param view - What the page shows.
 * @returns Those of the filter, first what waits for the person.
 */
export function listedCards(
  view: Pick<View, "board" | "group" | "filter">,
): Card[] {
  return PLACES.flatMap((place) => sectionCards(view, place)).filter(
    (card) => view.filter === "all" || filterOf(card) === view.filter,
  );
}

/** How far some topics are. */
export interface Tally {
  total: number;
  /** Also those only left to close. */
  done: number;
  going: number;
  yours: number;
}

/**
 * Counts how far some topics are. The discarded ones do not count.
 * @param cards - The topics.
 * @returns The counts.
 */
export function tallyOf(cards: readonly Card[]): Tally {
  const counted = cards.filter(
    ({ section, state }) => section !== "done" || state !== "discarded",
  );

  return {
    total: counted.length,
    done: counted.filter((card) => filterOf(card) === "done").length,
    going: counted.filter((card) => filterOf(card) === "going").length,
    yours: counted.filter(({ section }) => section === "yours").length,
  };
}

/** The groups, those with something left apart from the rest. */
export interface GroupLists {
  active: BoardGroup[];
  finished: BoardGroup[];
}

/**
 * Splits the groups.
 * @param board - What was read.
 * @returns Those with something left, and the finished ones.
 */
export function splitGroups(board: Pick<PageState, "groups">): GroupLists {
  return {
    active: board.groups.filter(({ finished }) => !finished),
    finished: board.groups.filter(({ finished }) => finished),
  };
}

/**
 * Whether the panel can open the session of a topic again.
 * @param card - The topic.
 * @returns False if it is alive or there is no open PR to go on with.
 */
export function canResume(card: Card): boolean {
  return (
    card.session === null &&
    card.issue !== null &&
    card.prs.some(({ state }) => state === "OPEN")
  );
}

/**
 * Splits the decisions of a topic.
 * @param decisions - Them, in the order they were written.
 * @returns Those that put something at risk, and the rest.
 */
export function splitDecisions(decisions: readonly Decision[]): {
  risky: Decision[];
  others: Decision[];
} {
  return {
    risky: decisions.filter(({ risk }) => !!risk),
    others: decisions.filter(({ risk }) => !risk),
  };
}

/**
 * A topic as it is after what was just done with it.
 * @param card - What the board says.
 * @param action - What was done.
 * @returns It; the same one if the board already tells it.
 */
function after(card: Card, action: Action): Card {
  if (action === "close") {
    if (card.reason !== "to-close") return card;
    const steps = { ...card.steps, closed: true };

    return { ...card, section: "done", reason: null, steps };
  }

  if (card.starting || card.session !== null) return card;
  const section = card.section === "next" ? "working" : card.section;

  return { ...card, section, starting: true, canStart: false };
}

/**
 * Puts over the board what was just done here, until the board tells it.
 * @param board - What was read.
 * @param settled - What was done, by the key of each topic.
 * @param now - The time.
 * @returns The board with it. What is old is not trusted.
 */
export function withSettled(
  board: PageState,
  settled: ReadonlyMap<string, Settled>,
  now: number,
): PageState {
  if (settled.size === 0) return board;

  return {
    ...board,
    cards: board.cards.map((card) => {
      const one = settled.get(card.key);

      return one === undefined || now - one.at > SETTLED_MS
        ? card
        : after(card, one.action);
    }),
  };
}

/**
 * Whether a board may replace another.
 * @param next - The one that came.
 * @param current - The one that is shown.
 * @returns False if it was read before: two answers may cross.
 */
export function isNewer(
  next: Pick<PageState, "readAt">,
  current: Pick<PageState, "readAt"> | null,
): boolean {
  return (
    current === null || Date.parse(next.readAt) >= Date.parse(current.readAt)
  );
}

/** What the summary of closing several topics needs. */
export interface ClosingCount {
  closed: number;
  /** How many were surely not closed, tried or not. */
  kept: number;
  /** Of how many it is not known. */
  unknown: number;
  /** How many are left to try. */
  left: number;
}

/**
 * Counts how the closing of several topics goes.
 * @param closings - Them.
 * @returns The counts.
 */
export function countClosings(closings: Closings): ClosingCount {
  const all = [...(closings.results?.values() ?? [])].map(({ state }) => state);

  /**
   * Counts the topics that are in some states.
   * @param states - Which ones.
   * @returns How many there are.
   */
  const count = (...states: Array<Closing["state"]>): number =>
    all.filter((state) => states.includes(state)).length;

  const closed = count("closed");
  const kept = count("kept", "open", "skipped");
  const unknown = count("unknown");

  return {
    closed,
    kept,
    unknown,
    left: closings.keys.length - closed - kept - unknown,
  };
}
