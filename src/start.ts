/**
 * @file Starts a topic, or resumes one whose session is gone, with the `issue-flow` of its
 * repo in a terminal. What the page saw may be old, so everything is read again right before.
 */
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { buildBoard, isUntaken, type Board, type Card } from "./board.js";
import type { TerminalJob } from "./cmux.js";
import type { Config } from "./config.js";
import { issueFlow } from "./issue-flow.js";
import {
  findPlaces,
  listTopics,
  type BoardInput,
  type Place,
} from "./places.js";
import type { Programs } from "./programs.js";
import { CLAUDE_VARIABLE } from "./sessions.js";
import type { Starting } from "./starting.js";
import { assertId, openTerminal, TerminalError } from "./terminal.js";

/** What opening a topic needs. */
export interface TopicTools {
  programs: Programs;
  /** Reads the repos and this computer again. */
  read: () => Promise<BoardInput>;
  /** The same one for every call. */
  starting: Starting;
  /** Opens a terminal; `openTerminal` unless said. */
  open?: (job: TerminalJob, config: Config) => Promise<"cmux" | "default">;
}

/** It was opened, or why not. */
export type Opened<Reason extends string> =
  { ok: true } | { ok: false; reason: Reason };

/** Why a topic does not start. */
export type StartReason = "full" | "starting" | "no-guard" | "not-free";

/** Why a topic is not resumed. */
export type ResumeReason = "starting" | "no-guard" | "not-open";

/** The settings of claude-repo-guard, which are there if the repo has it. */
const GUARD = join(".claude", "repo-guard.config.json");

/** What runs a program with a variable, and becomes it. */
const ENV = "/usr/bin/env";

/** A name of a branch that means nothing to a shell or to the flags of a command. */
const PLAIN_BRANCH = /^[\w][\w./+#-]*$/u;

/**
 * Whether a topic can start.
 * @param card - It, if it is known.
 * @returns True if nobody works on it and an agent may.
 */
function isStartable(card: Card | undefined): card is Card {
  return (
    card !== undefined && isUntaken(card, card.session) && !card.needsHuman
  );
}

/**
 * How Claude would ask for permissions in the repo of the work.
 * @param place - Where the topic is.
 * @param config - The settings.
 * @returns The arguments of `issue-flow` for it; null if the repo has no guard, and there
 *   Claude would ask at each step.
 */
function permissionsOf(place: Place, config: Config): string[] | null {
  if (config.repos[place.repo]?.permissions === "free") return ["--free"];

  return place.checkout !== null && existsSync(join(place.checkout, GUARD))
    ? []
    : null;
}

/** What to run for a topic, and where. */
interface FlowJob {
  id: string;
  repo: string;
  /** Its main checkout. */
  checkout: string;
  /** What `issue-flow` does. */
  args: string[];
  /** The title of the group of the topic; null if it is loose. */
  group: string | null;
}

/**
 * The title of the group of a topic.
 * @param board - The groups are there.
 * @param card - The topic.
 * @returns It, or null if it is loose.
 */
function groupOf(board: Board, card: Card): string | null {
  return board.groups.find(({ key }) => key === card.group)?.title ?? null;
}

/**
 * Runs the `issue-flow` of a repo in a terminal.
 * @param job - What to run.
 * @param config - The settings, which say in which terminal.
 * @param tools - What opens it.
 * @throws TerminalError if there is no terminal or no `issue-flow`.
 */
async function openFlow(
  job: FlowJob,
  config: Config,
  tools: TopicTools,
): Promise<void> {
  const { programs } = tools;
  const { id, repo, checkout, args, group } = job;
  const flow = await issueFlow(repo, checkout, programs);
  if ("problem" in flow) throw new TerminalError(flow.problem);
  const open =
    tools.open ??
    (async (terminal, settings) =>
      openTerminal(terminal, settings, { programs }));

  // NOTE: the shell of a terminal does not get the environment of the panel.
  const claude = programs.env[CLAUDE_VARIABLE] ?? "";
  const shared = isAbsolute(claude)
    ? [ENV, `${CLAUDE_VARIABLE}=${claude}`]
    : [];

  const argv = [...shared, flow.file, ...flow.args, ...args];
  await open({ cwd: checkout, argv, name: id, group }, config);
}

/**
 * Opens a topic unless it is already being opened. It is taken before anything is waited
 * for, so of two calls at once only one goes on.
 * @param key - Its key.
 * @param kind - Whether it starts or is resumed.
 * @param starting - Those being opened.
 * @param body - Opens it, or says why not.
 * @returns What the body says, or `starting`.
 * @throws What the body throws. The topic is free again, unless its terminal may be open.
 */
async function hold<Reason extends string>(
  key: string,
  kind: "start" | "resume",
  starting: Starting,
  body: () => Promise<Reason | null>,
): Promise<Opened<Reason | "starting">> {
  if (!starting.begin(key, kind)) return { ok: false, reason: "starting" };
  let isOpen = false;

  try {
    const reason = await body();
    isOpen = reason === null;

    return reason === null ? { ok: true } : { ok: false, reason };
  } catch (error) {
    isOpen = error instanceof TerminalError && error.maybeOpened;
    throw error;
  } finally {
    if (!isOpen) starting.end(key);
  }
}

/**
 * Starts a topic in the main checkout of the repo that lists it.
 * @param card - The topic, as the page has it.
 * @param board - The last one: what it already refuses is not read again.
 * @param tools - What reads and opens.
 * @returns Whether it was opened, or why not.
 * @throws Error if its id is not one; TerminalError if nothing could be opened.
 * @example await startTopic(card, board, tools) // { ok: true }
 */
export async function startTopic(
  card: Card,
  board: Board,
  tools: TopicTools,
): Promise<Opened<StartReason>> {
  assertId(card.id);
  const { key } = card;
  const { starting } = tools;

  return hold<StartReason>(key, "start", starting, async () => {
    /**
     * Why a board does not let it start.
     * @param from - The board.
     * @returns The reason, or null.
     */
    const refusal = (from: Board): StartReason | null => {
      if (!isStartable(from.cards.find((one) => one.key === key))) {
        return "not-free";
      }

      return from.slots.used >= from.slots.total ? "full" : null;
    };

    const known = refusal(board);
    if (known !== null) return known;

    const input = await tools.read();
    starting.settle(buildBoard({ ...input, starting: new Set() }).cards);
    const fresh = buildBoard({ ...input, starting: starting.before(key) });
    const now = refusal(fresh);
    if (now !== null) return now;

    const place = findPlaces(input).get(key);
    if (!place?.mainCheckout) return "not-free";
    const permissions = permissionsOf(place, input.config);
    if (permissions === null) return "no-guard";

    await openFlow(
      {
        id: place.id,
        repo: place.mainRepo,
        checkout: place.mainCheckout,
        args: ["topics", "start", place.id, ...permissions],
        group: groupOf(fresh, card),
      },
      input.config,
      tools,
    );

    return null;
  });
}

/**
 * The branch a topic is resumed on.
 * @param input - What was read.
 * @param key - Its key.
 * @param place - Where it is.
 * @returns The arguments that say it; none if it is not known or its name is strange, and
 *   then `issue-flow` finds it or asks.
 */
function branchOf(input: BoardInput, key: string, place: Place): string[] {
  const prs = listTopics(input).find((one) => one.key === key)?.topic.prs ?? [];
  const branches = prs.flatMap(({ state, branch }) =>
    state === "OPEN" && branch !== null ? [branch] : [],
  );

  const branch =
    branches.find((one) => one === place.worktree?.branch) ?? branches[0];

  return branch !== undefined && PLAIN_BRANCH.test(branch)
    ? ["--resume", branch]
    : [];
}

/**
 * Opens again a topic with an open PR whose session is gone, in the repo where it is worked.
 * It already has its slot.
 * @param card - The topic, as the page has it.
 * @param tools - What reads and opens.
 * @returns Whether it was opened, or why not.
 * @throws Error if its id is not one; TerminalError if nothing could be opened.
 * @example await resumeTopic(card, tools) // { ok: true }
 */
export async function resumeTopic(
  card: Card,
  tools: TopicTools,
): Promise<Opened<ResumeReason>> {
  assertId(card.id);
  const { key } = card;

  return hold<ResumeReason>(key, "resume", tools.starting, async () => {
    const input = await tools.read();
    const board = buildBoard({ ...input, starting: new Set() });
    const fresh = board.cards.find((one) => one.key === key);
    const place = findPlaces(input).get(key);
    const issue = fresh?.issue?.number;
    if (
      place === undefined ||
      issue === undefined ||
      fresh?.session !== null ||
      !fresh.prs.some(({ state }) => state === "OPEN")
    ) {
      return "not-open";
    }

    const permissions = permissionsOf(place, input.config);
    if (permissions === null || place.checkout === null) return "no-guard";

    const branch = branchOf(input, key, place);
    await openFlow(
      {
        id: place.id,
        repo: place.repo,
        checkout: place.checkout,
        args: ["issue", "start", String(issue), ...branch, ...permissions],
        group: groupOf(board, card),
      },
      input.config,
      tools,
    );

    return null;
  });
}
