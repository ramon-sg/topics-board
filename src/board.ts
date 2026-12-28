/**
 * @file Joins what was read into the state of the panel. It is pure: it reads nothing, not
 * even the time. The board goes to the page, so it has no folder of this computer nor
 * anything of the sessions that are not of a topic.
 */
import { withoutHome } from "./home.js";
import {
  findPlaces,
  isOver,
  keyOf,
  listTopics,
  lookupKey,
  type BoardInput,
  type Listed,
  type Place,
} from "./places.js";
import { problemsOf, type BoardProblem } from "./problems.js";
import type { RepoData } from "./repos.js";
import type {
  Concession,
  Guidelines,
  TopicIssue,
  TopicPr,
  TopicState,
} from "./topics-data.js";

/** Where a card goes. */
export type Section = "yours" | "working" | "next" | "blocked" | "done";

/** Why it is there, when the section does not say it. */
export type Reason =
  "ready" | "blocked" | "session-waiting" | "to-close" | "unread" | null;

/** A topic named by another thing. */
export interface TopicRef {
  key: string;
  /** Its id if the topic is not known. */
  title: string;
}

/** A PR of a card. */
export type CardPr = Pick<
  TopicPr,
  "number" | "url" | "state" | "draft" | "attention"
>;

/** Which steps of a topic are behind. */
export interface Steps {
  issue: boolean;
  pr: boolean;
  /** False while another PR of the topic is open. */
  merged: boolean;
  /**
   * Null if it cannot be known: with data of version 2, or if the worktrees of its repo are
   * not known.
   */
  closed: boolean | null;
}

/** A topic, as the page shows it. */
export interface Card {
  /** The repo that lists it and its id: `owner/repo:id`. */
  key: string;
  id: string;
  mainRepo: string;
  /** Where the work happens. */
  repo: string;
  /** The key of its group; null if it is loose. */
  group: string | null;
  title: string;
  summary: string;
  doneWhen: string;
  section: Section;
  reason: Reason;
  /** What GitHub says, whatever the section. */
  state: TopicState;
  /** Whether a person does it and no agent takes it. */
  needsHuman: boolean;
  starting: boolean;
  /** Whether it can be offered to start; the slots are apart. */
  canStart: boolean;
  issue: TopicIssue | null;
  prs: CardPr[];
  steps: Steps;
  waitingFor: TopicRef[];
  /** How many topics wait for it, directly or through others. */
  unblocks: number;
  /** Since the last change of its PRs, in milliseconds at `readAt`; null if not known. */
  ageMs: number | null;
  /** Its session, alive on this computer; null without one. */
  session: { url: string | null; waiting: boolean } | null;
  hasWorktree: boolean;
}

/** How many topics of a group are in each place. `done` leaves out the discarded. */
export type Progress = Record<Section, number> & {
  total: number;
  discarded: number;
};

/** A group of topics. */
export interface BoardGroup {
  /** The repo that lists it and its id. */
  key: string;
  repo: string;
  title: string;
  goal: string;
  outOfScope: string;
  order: string;
  guidelines: Guidelines;
  progress: Progress;
  /** Whether it has topics and nothing is left of any, not even to close. */
  finished: boolean;
}

/** An open concession. */
export interface BoardConcession {
  /** The repo that holds it and its name. */
  key: string;
  repo: string;
  /** The key of the group of its topic, if it has one. */
  group: string | null;
  topic: TopicRef;
  title: string;
  issue: number | null;
  pr: number | null;
  today: string;
  complete: string;
  meanwhile: string;
  revisit: { reason: string | null } & (
    | { kind: "topic"; topic: TopicRef }
    | { kind: "date"; date: string }
    | { kind: "signal"; text: string }
  );
  due: boolean;
}

/** Something invented that nobody connected. */
export interface BoardStub {
  repo: string;
  /** From the root of the repo. */
  path: string;
  group: string | null;
  consumer: TopicRef;
  provider: TopicRef;
}

/** The state of the panel. */
export interface Board {
  /** When it was read. */
  readAt: string;
  slots: { used: number; total: number };
  /** Whether more topics wait for the ok than are being worked on. */
  moreWaitingThanWorking: boolean;
  groups: BoardGroup[];
  cards: Card[];
  /** The due ones first. */
  concessions: BoardConcession[];
  stubs: BoardStub[];
  problems: BoardProblem[];
}

/** The label of the issues no agent takes. */
const HUMAN_LABEL = "needs-human";

/** The page of a session. */
const SESSION_URL = "https://claude.ai/code/";

/** The state of a topic whose issue is there, and its PR is not. */
const WITH_ISSUE = "with-issue";

/** Where each state goes when nothing else decides: one with an issue, if it is being worked on. */
const SECTIONS: Record<TopicState, Section> = {
  free: "next",
  blocked: "blocked",
  unread: "blocked",
  "with-issue": "working",
  "in-progress": "working",
  done: "done",
  discarded: "done",
};

/** What decides where a card goes. */
interface Situation {
  listed: Listed;
  place: Place | undefined;
  needsHuman: boolean;
  starting: boolean;
}

/**
 * Whether a topic is over and something of it is still open here. A merged PR is not enough:
 * with the issue open there are stages left, and closing would end their work.
 * @param listed - The topic.
 * @param place - What this computer has of it.
 * @returns True if so; always false with data of version 2, which has no branches.
 */
function isToClose(listed: Listed, place: Place | undefined): boolean {
  const { data, topic } = listed;
  if (data.dataVersion === 2 || !isOver(topic)) return false;
  if (topic.prs.some(({ state }) => state === "OPEN")) return false;

  // NOTE: without an open PR, the worktree of the place is the one of a merged PR.
  return !!place?.worktree || !!place?.workspaces.length;
}

/**
 * Whether nobody works on a topic: it is free, or it has its issue but no open PR and no
 * session, as when the one that began it ended early.
 * @param topic - It, or its card.
 * @param topic.state - Where it stands.
 * @param topic.prs - All of them.
 * @param session - Its session on this computer; null without one.
 * @returns True if so, whoever may take it.
 * @example isUntaken(card, card.session)
 */
export function isUntaken(
  { state, prs }: { state: TopicState; prs: ReadonlyArray<{ state: string }> },
  session: object | null,
): boolean {
  if (session !== null) return false;

  return (
    state === "free" ||
    (state === WITH_ISSUE && !prs.some((pr) => pr.state === "OPEN"))
  );
}

/**
 * Decides where a card goes and why. What the PR asks comes first, then what is left to
 * close and then what the session asks.
 * @param situation - The topic and what this computer has of it.
 * @returns The section and the reason.
 */
function sectionOf(situation: Situation): { section: Section; reason: Reason } {
  const { listed, place, needsHuman, starting } = situation;
  const { state, prs } = listed.topic;
  const asked = prs.map(({ attention }) => attention);
  if (asked.includes("blocked")) return { section: "yours", reason: "blocked" };
  if (asked.includes("ready")) return { section: "yours", reason: "ready" };
  if (isToClose(listed, place)) return { section: "yours", reason: "to-close" };
  if (place?.session?.waiting) {
    return { section: "yours", reason: "session-waiting" };
  }

  if (needsHuman && (state === "free" || state === WITH_ISSUE)) {
    return { section: "yours", reason: null };
  }

  const section = isUntaken(listed.topic, place?.session ?? null)
    ? "next"
    : SECTIONS[state];

  return {
    section: starting ? "working" : section,
    reason: state === "unread" ? "unread" : null,
  };
}

/** The topics by their key in lower case. */
type Topics = ReadonlyMap<string, Listed>;

/**
 * Counts the topics that wait for one, directly or through others. Those that are over do
 * not wait.
 * @param listed - The topic.
 * @param topics - All of them, of every repo.
 * @returns How many, without counting itself even if they wait in a circle.
 */
function countUnblocked(listed: Listed, topics: Topics): number {
  const seen = new Set([listed.key.toLowerCase()]);
  // NOTE: a Set also goes through what is added to it meanwhile.
  for (const key of seen) {
    const from = topics.get(key);
    for (const reference of from?.topic.unblocks ?? []) {
      const next = lookupKey(from?.data.repo ?? "", reference);
      const waits = topics.get(next)?.topic;
      if (waits === undefined || !isOver(waits)) seen.add(next);
    }
  }

  return seen.size - 1;
}

/**
 * How long ago the PRs of a topic changed.
 * @param prs - Its PRs. A merged one counts from its merge.
 * @param now - The time.
 * @returns The milliseconds since the last change; null without dates.
 */
function ageOf(prs: TopicPr[], now: Date): number | null {
  const changes = prs.flatMap(({ mergedAt, updatedAt }) => {
    const change = mergedAt ?? updatedAt;

    return change === null ? [] : [Date.parse(change)];
  });

  return changes.length === 0
    ? null
    : Math.max(0, now.getTime() - Math.max(...changes));
}

/**
 * Which steps of a topic are behind.
 * @param listed - What its repo says of it.
 * @param section - Where its card goes: one still to close is not closed.
 * @param hasCheckout - Whether the worktrees of its repo are known.
 * @returns True for those that are.
 */
function stepsOf(
  listed: Listed,
  section: Section,
  hasCheckout: boolean,
): Steps {
  const { issue, prs } = listed.topic;
  const over = isOver(listed.topic);
  const isKnown = !over || (listed.data.dataVersion !== 2 && hasCheckout);

  return {
    issue: issue !== null,
    pr: prs.length > 0,
    merged: prs.length > 0 && prs.every((pr) => pr.state === "MERGED"),
    closed: isKnown ? over && section === "done" : null,
  };
}

/**
 * What the page shows of the session of a topic.
 * @param place - What this computer has of the topic.
 * @returns Its link and whether it waits; null without one.
 */
function sessionOf(place: Place | undefined): Card["session"] {
  const session = place?.session ?? null;
  if (session === null) return null;
  const { remoteId, waiting } = session;

  return {
    url: remoteId === null ? null : `${SESSION_URL}${remoteId}`,
    waiting,
  };
}

/**
 * Finds the topic something names.
 * @param topics - All of them.
 * @param repo - The repo that names it.
 * @param reference - What it writes.
 * @returns Its key and title.
 */
function refOf(topics: Topics, repo: string, reference: string): TopicRef {
  const known = topics.get(lookupKey(repo, reference));
  const written = reference.includes(":") ? reference : keyOf(repo, reference);

  return {
    key: known?.key ?? written,
    title: known?.topic.title || reference,
  };
}

/**
 * Makes the card of a topic.
 * @param listed - What its repo says of it.
 * @param place - What this computer has of it.
 * @param input - What was read.
 * @param topics - All of them, by key.
 * @returns What the page shows of it.
 */
function cardOf(
  listed: Listed,
  place: Place | undefined,
  input: BoardInput,
  topics: Topics,
): Card {
  const { key, data, topic, repo } = listed;
  const { id, state, issue, prs } = topic;
  const needsHuman =
    issue?.labels.some((label) => label.toLowerCase() === HUMAN_LABEL) ?? false;

  const starting = input.starting.has(key);
  const where = sectionOf({ listed, place, needsHuman, starting });

  return {
    key,
    id,
    mainRepo: data.repo,
    repo,
    group: topic.group === null ? null : keyOf(data.repo, topic.group),
    title: topic.title || id,
    summary: topic.summary,
    doneWhen: topic.doneWhen,
    ...where,
    state,
    needsHuman,
    starting,
    canStart:
      isUntaken(topic, place?.session ?? null) && !needsHuman && !starting,
    issue,
    prs: prs.map(({ number, url, state: stage, draft, attention }) => ({
      number,
      url,
      state: stage,
      draft,
      attention,
    })),
    steps: stepsOf(listed, where.section, input.worktrees[repo] !== undefined),
    waitingFor: topic.waitingFor.map((awaited) =>
      refOf(topics, data.repo, awaited),
    ),
    unblocks: countUnblocked(listed, topics),
    ageMs: ageOf(prs, input.now),
    session: sessionOf(place),
    hasWorktree: !!place?.worktree,
  };
}

/**
 * Counts where the topics of a group are.
 * @param cards - Those of the group.
 * @returns How many in each place.
 */
function progressOf(cards: Card[]): Progress {
  /**
   * How many are in a section.
   * @param section - One of the five.
   * @returns The number.
   */
  const inSection = (section: Section): number =>
    cards.filter((card) => card.section === section).length;

  const discarded = cards.filter(
    ({ section, state }) => section === "done" && state === "discarded",
  ).length;

  return {
    total: cards.length,
    done: inSection("done") - discarded,
    discarded,
    yours: inSection("yours"),
    working: inSection("working"),
    next: inSection("next"),
    blocked: inSection("blocked"),
  };
}

/**
 * The groups of a repo.
 * @param data - The repo.
 * @param cards - All of them.
 * @param worktrees - What is known of each repo. A finished topic of any other may still be
 *   open, so its group is not finished.
 * @returns Its groups.
 */
function groupsOf(
  data: RepoData,
  cards: Card[],
  worktrees: BoardInput["worktrees"],
): BoardGroup[] {
  return data.groups.map((group) => {
    const key = keyOf(data.repo, group.id);
    const own = cards.filter((card) => card.group === key);
    const progress = progressOf(own);

    return {
      key,
      repo: data.repo,
      title: group.title || group.id,
      goal: group.goal,
      outOfScope: group.outOfScope,
      order: group.order,
      guidelines: group.guidelines,
      progress,
      finished:
        own.length > 0 &&
        own.every(
          ({ section, repo }) =>
            section === "done" && worktrees[repo] !== undefined,
        ),
    };
  });
}

/**
 * The open concessions, each one once: the repo that holds one lists it, and so does the
 * main repo of its topic, which is the one that knows if it is due.
 * @param repos - The repos that were read.
 * @param topics - All of them, by key.
 * @param groupOf - The group of a topic, by its key.
 * @returns Them, the due ones first.
 */
function concessionsOf(
  repos: RepoData[],
  topics: Topics,
  groupOf: (key: string) => string | null,
): BoardConcession[] {
  const listed = repos.flatMap((data) =>
    data.concessions
      .filter(({ status }) => status === "open")
      .map((one) => ({ one, from: data.repo, own: !one.topic.includes(":") })),
  );

  const found = new Map<string, { one: Concession; from: string }>();
  for (const own of [true, false]) {
    for (const entry of listed.filter((each) => each.own === own)) {
      const key = keyOf(entry.one.repo, entry.one.slug).toLowerCase();
      if (!found.has(key)) found.set(key, entry);
    }
  }

  const all = [...found.values()].map(({ one, from }): BoardConcession => {
    const topic = refOf(topics, from, one.topic);
    const { revisit } = one;

    return {
      key: keyOf(one.repo, one.slug),
      repo: one.repo,
      group: groupOf(topic.key),
      topic,
      title: one.title || one.slug,
      issue: one.issue || null,
      pr: one.pr || null,
      today: one.today,
      complete: one.complete,
      meanwhile: one.meanwhile,
      revisit:
        revisit.kind === "topic"
          ? {
              kind: "topic",
              topic: refOf(topics, from, revisit.id),
              reason: revisit.reason,
            }
          : revisit,
      due: one.due,
    };
  });

  return [...all.filter(({ due }) => due), ...all.filter(({ due }) => !due)];
}

/**
 * Whether a topic uses a slot, apart from those being started. One with an issue only does
 * while its session is alive.
 * @param card - The topic.
 * @returns True if so.
 */
function usesSlot(card: Card): boolean {
  const { state, session } = card;

  return state === "in-progress" || (state === WITH_ISSUE && session !== null);
}

/**
 * Builds the state of the panel.
 * @param input - What was read of the repos and of this computer, and the time.
 * @returns The board, ready for the page.
 * @example buildBoard(input).cards.filter(({ section }) => section === "yours")
 */
export function buildBoard(input: BoardInput): Board {
  const listed = listTopics(input);
  const places = findPlaces(input);
  const repos = input.repos.flatMap((data) =>
    "problem" in data ? [] : [data],
  );

  const topics = new Map(listed.map((one) => [one.key.toLowerCase(), one]));
  const cards = listed.map((one) =>
    cardOf(one, places.get(one.key), input, topics),
  );

  const groupByCard = new Map(cards.map(({ key, group }) => [key, group]));

  /**
   * The group of a topic.
   * @param key - The key of the topic.
   * @returns The key of the group, or null.
   */
  const groupOf = (key: string): string | null => groupByCard.get(key) ?? null;

  // NOTE: one being started counts even if its repo could not be read this time.
  const used = new Set([
    ...cards.filter(usesSlot).map(({ key }) => key),
    ...input.starting,
  ]);

  const board: Board = {
    readAt: input.now.toISOString(),
    slots: { used: used.size, total: input.config.slots },
    moreWaitingThanWorking:
      cards.filter(({ reason }) => reason === "ready").length >
      cards.filter(({ section }) => section === "working").length,
    groups: repos.flatMap((data) => groupsOf(data, cards, input.worktrees)),
    cards,
    concessions: concessionsOf(repos, topics, groupOf),
    stubs: repos.flatMap(({ repo, pendingStubs }) =>
      pendingStubs.map((stub) => {
        const consumer = refOf(topics, repo, stub.consumer);
        const provider = refOf(topics, repo, stub.provider);

        return {
          repo,
          path: stub.path,
          group: groupOf(consumer.key) ?? groupOf(provider.key),
          consumer,
          provider,
        };
      }),
    ),
    problems: problemsOf(input, listed),
  };

  return withoutHome(board, input.home);
}
