/**
 * @file Closes a topic that is over: ends what runs in its worktree, has `issue-flow` delete
 * it and closes its terminal. Whatever could lose work, or is not certain, stops it and is
 * told; it is looked at before touching anything and again right before deleting.
 */
import { existsSync } from "node:fs";
import { buildBoard, type Card } from "./board.js";
import { closeWorkspace, CMUX_TIMES } from "./cmux.js";
import { startedBy } from "./flow-command.js";
import { issueFlow, type IssueFlow } from "./issue-flow.js";
import { dirtOf, isUnpushed, leftBranch, type MergedPrs } from "./loss.js";
import { messages } from "./messages.js";
import { realPath } from "./paths.js";
import { findPlaces, listTopics, type Place } from "./places.js";
import { previewOf, type ClosePreview } from "./preview.js";
import type { Programs } from "./programs.js";
import { run } from "./run.js";
import { systemProcesses } from "./system-processes.js";
import { assertId } from "./terminal.js";
import {
  endAll,
  FIRST_PID,
  isClaudeCommand,
  lookAt,
  runningIn,
  sessionsIn,
  type CloseTimes,
  type CloseTools,
  type Running,
  type Tools,
} from "./worktree-processes.js";
import { readCheckout, type Checkout, type Worktree } from "./worktrees.js";

export type { CloseTimes, CloseTools } from "./worktree-processes.js";

/** Why a topic was not closed, or not all of it. */
export type CloseReason =
  /** It has changes in no commit, or something of git half done; nothing was deleted. */
  | "dirty"
  /** It has commits that are not on GitHub, or that is not known; nothing was deleted. */
  | "unpushed"
  /** Someone locked its worktree by hand; nothing was touched. */
  | "locked"
  /** A session started outside the panel has its worktree; nothing was touched. */
  | "started"
  /** The panel runs in its worktree; nothing was touched. */
  | "own"
  /** A Claude session there is, or may be, at work; its worktree was not deleted. */
  | "working"
  /** Its worktree and its terminal are still there. */
  | "kept"
  /** Its worktree is gone, and its terminal may be open. */
  | "busy";

/** The worktree to delete, as it was found. */
interface Target {
  folder: string;
  branch: string | null;
  /** The main checkout of its repo. */
  main: string;
  /** The id of the topic and the number of its issue: what its own start names. */
  id: string;
  issue: number | null;
  merged: MergedPrs;
}

/** The `issue-flow` that launched the session of a worktree. */
interface Launcher {
  pid: number;
  /** Its whole command: with another one, it is no longer the same process. */
  command: string;
  /** The lock it set. */
  lock: string;
}

/** Who has a worktree locked. */
type LockState =
  /** Nobody, or a process that is gone or runs in the worktree and ends with the rest. */
  | { is: "free" }
  | { is: "launcher"; launcher: Launcher }
  /** A person, or a process that must not be ended: why it is told so. */
  | { is: "held"; reason: "locked" | "started" };

const TIMES: CloseTimes = { ...CMUX_TIMES, exitMs: 5000 };

/** `prune` also stops the containers of the worktree and asks GitHub. */
const PRUNE_LIMITS = { timeoutMs: 600_000, maxBytes: 4_000_000 };

/** The lock `issue-flow` sets while the Claude it launched runs, with its own pid. */
const FLOW_LOCK = /^claude session issue-flow (\d+)$/u;

/** The one Claude sets itself on the worktrees it makes. */
const CLAUDE_LOCK = /^claude session \S+ \(pid (\d+)\)$/u;

/** The topics being closed, by key. */
const closing = new Map<string, Promise<CloseReason | null>>();

/**
 * Finds the worktree again, as git has it now.
 * @param target - It.
 * @param programs - How to run git.
 * @returns It and its repo; or why it is not to be deleted. The main checkout never is one.
 */
async function currentOf(
  target: Target,
  programs: Programs,
): Promise<{ checkout: Checkout; worktree: Worktree } | "dirty" | "kept"> {
  const checkout = await readCheckout(target.main, programs);
  if (checkout === null) return "kept";
  const worktree = checkout.worktrees.find(
    ({ path }) => realPath(path) === target.folder,
  );

  if (worktree === undefined) return "kept";
  if (realPath(checkout.path) === target.folder) return "kept";
  if (worktree.branch === target.branch) return { checkout, worktree };

  // NOTE: on no branch, it is most likely half way through a rebase.
  return worktree.branch === null ? "dirty" : "kept";
}

/**
 * Whether a command is the start of a topic, by its id or by the number of its issue.
 * @param command - It.
 * @param target - The worktree of the topic.
 * @returns True if so.
 */
function isStartOf(command: string, target: Target): boolean {
  const started = startedBy(command);
  if (started === null) return false;
  const own = started.what === "topic" ? target.id : target.issue;

  return own !== null && started.name === String(own);
}

/**
 * Whether a process may be ended although it runs outside the worktree: only the `issue-flow`
 * that starts this topic, of this user, and never one this process comes from.
 * @param launcher - It, as its lock names it.
 * @param target - The worktree of the topic.
 * @param running - What runs now.
 * @returns True if so.
 */
function isEndable(
  launcher: Launcher,
  target: Target,
  running: Running,
): boolean {
  const { pid, command, lock } = launcher;
  const found = running.all.find((one) => one.pid === pid);

  return (
    pid > FIRST_PID &&
    found?.uid === process.getuid?.() &&
    !running.line.has(pid) &&
    FLOW_LOCK.test(lock) &&
    isStartOf(command, target)
  );
}

/**
 * Finds who has a worktree locked.
 * @param lock - What git says of it.
 * @param target - The worktree.
 * @param tools - What looks at processes.
 * @returns It.
 * @throws Error if the processes cannot be listed.
 */
async function lockStateOf(
  lock: string | null,
  target: Target,
  tools: Tools,
): Promise<LockState> {
  if (lock === null) return { is: "free" };
  const [, written] = FLOW_LOCK.exec(lock) ?? CLAUDE_LOCK.exec(lock) ?? [];
  const pid = Number(written ?? 0);
  if (pid === 0) return { is: "held", reason: "locked" };
  const running = await runningIn(target.folder, tools);
  const isThere = running.all.some((one) => one.pid === pid);
  if (!isThere || running.pids.includes(pid)) return { is: "free" };
  const command = (await tools.processes.commandOf(pid)) ?? "";
  const launcher = { pid, command, lock };

  if (isEndable(launcher, target, running)) return { is: "launcher", launcher };
  const isSession = startedBy(command) !== null || isClaudeCommand(command);

  return { is: "held", reason: isSession ? "started" : "locked" };
}

/**
 * What keeps the worktree from being deleted without losing anything.
 * @param target - It.
 * @param tools - How to run git and gh, and to look at processes.
 * @returns The reason or, without one, who has it locked.
 * @throws Error if the processes cannot be listed.
 */
async function obstacleOf(
  target: Target,
  tools: Tools,
): Promise<CloseReason | Exclude<LockState, { is: "held" }>> {
  const { programs, times } = tools;
  const current = await currentOf(target, programs);
  if (typeof current === "string") return current;
  const { checkout, worktree } = current;
  const state = await lockStateOf(worktree.lock, target, tools);
  if (state.is === "held") return state.reason;
  const dirt = await dirtOf(worktree.path, checkout, programs, times.searchMs);
  if (dirt !== null) {
    if (dirt.nested !== null) tools.onNested?.(dirt.nested);

    return "dirty";
  }

  return (await isUnpushed(worktree, target.merged, programs))
    ? "unpushed"
    : state;
}

/**
 * Ends the `issue-flow` that launched the session: once Claude ends it may stay asking in the
 * terminal. It may have taken its lock away by then, but no other may be there.
 * @param launcher - It, as found before ending Claude.
 * @param target - The worktree.
 * @param tools - What lists and signals.
 * @returns As `endAll`; `left` too if it is not known to be the same process any more.
 * @throws Error if the processes cannot be listed.
 */
async function endLauncher(
  launcher: Launcher,
  target: Target,
  tools: Tools,
): Promise<"ended" | "left" | "working"> {
  const { pid, command, lock } = launcher;
  const current = await currentOf(target, tools.programs);
  if (typeof current === "string") return "left";
  const { lock: now } = current.worktree;
  if (now !== null && now !== lock) return "left";

  /**
   * Looks at it again.
   * @returns Its pid; none if it is gone or may not be signalled.
   */
  const list = async (): Promise<number[]> => {
    const running = await runningIn(target.folder, tools);
    const isSame =
      isEndable(launcher, target, running) &&
      (await tools.processes.commandOf(pid)) === command;

    return isSame ? [pid] : [];
  };

  if ((await list()).length > 0) {
    return endAll(list, target.folder, tools);
  }

  // NOTE: it ended by itself, or what has its pid now is something else or cannot be read.
  const { all } = await runningIn(target.folder, tools);

  return all.every((one) => one.pid !== pid) ? "ended" : "left";
}

/**
 * Takes away the lock of a session whose process is gone: `prune` leaves a locked worktree.
 * @param target - The worktree.
 * @param tools - What looks at processes and runs git.
 * @returns Whether it is not locked now. The lock of a live process, or of a person, stays.
 * @throws Error if the processes cannot be listed.
 */
async function releaseLock(target: Target, tools: Tools): Promise<boolean> {
  const { programs } = tools;
  const current = await currentOf(target, programs);
  if (typeof current === "string") return false;
  const { lock, path } = current.worktree;
  if (lock === null) return true;
  const state = await lockStateOf(lock, target, tools);
  if (state.is !== "free") return false;
  const { code } = await run(
    programs.find("git") ?? "git",
    ["worktree", "unlock", path],
    { cwd: target.main, env: programs.env, ...PRUNE_LIMITS },
  );

  return code === 0;
}

/**
 * Has `issue-flow` delete the worktree, which looks at everything once more on its own.
 * @param target - The worktree.
 * @param flow - The `issue-flow` of its repo.
 * @param programs - What to run it with.
 * @returns Whether it is gone: it also ends well when it decides not to delete it.
 */
async function prune(
  target: Target,
  flow: IssueFlow,
  programs: Programs,
): Promise<boolean> {
  const { folder, main } = target;
  await run(
    flow.file,
    [...flow.args, "worktree", "prune", "--only", folder, "--yes"],
    { cwd: main, env: programs.env, ...PRUNE_LIMITS },
  );

  const checkout = await readCheckout(main, programs);

  return (
    checkout !== null &&
    !existsSync(folder) &&
    checkout.worktrees.every(({ path }) => path !== folder)
  );
}

/**
 * Ends what runs in a worktree and deletes it, if that still loses nothing.
 * @param target - The worktree.
 * @param flow - The `issue-flow` of its repo.
 * @param launcher - The one that opened its session, if it is there.
 * @param tools - What it needs.
 * @returns What stopped it, or null if it is gone.
 * @throws Error if the processes cannot be listed.
 */
async function endAndDelete(
  target: Target,
  flow: IssueFlow,
  launcher: Launcher | null,
  tools: Tools,
): Promise<CloseReason | null> {
  const { programs } = tools;
  const { folder } = target;

  /**
   * What still runs in the worktree.
   * @returns The ids of those that can be ended.
   */
  const inside = async (): Promise<number[]> =>
    (await runningIn(folder, tools)).pids;

  let result = await endAll(inside, folder, tools);
  if (result === "ended" && launcher !== null) {
    result = await endLauncher(launcher, target, tools);
  }

  if (result !== "ended") return result === "working" ? "working" : "kept";

  if (!(await releaseLock(target, tools))) return "kept";
  const lost = await obstacleOf(target, tools);
  if (typeof lost === "string") return lost;
  const late = await inside();
  if (late.length > 0 || sessionsIn(folder, late, tools).length > 0) {
    return "kept";
  }

  return (await prune(target, flow, programs)) ? null : "kept";
}

/**
 * Deletes a worktree, with what runs in it.
 * @param target - It.
 * @param repo - The one it is of.
 * @param tools - What it needs.
 * @returns What stopped it, or null if it is gone.
 * @throws Error, before touching anything, if there is no `issue-flow` or the processes
 *   cannot be listed.
 */
async function removeWorktree(
  target: Target,
  repo: string,
  tools: Tools,
): Promise<CloseReason | null> {
  const { programs } = tools;
  const { folder, main } = target;
  if ((await runningIn(folder, tools)).isOwn) return "own";
  const state = await obstacleOf(target, tools);
  if (typeof state === "string") return state;
  const launcher = state.is === "launcher" ? state.launcher : null;
  const flow = await issueFlow(repo, main, programs);
  if ("problem" in flow) throw new Error(flow.problem);

  const { isWorking, sessions } = await lookAt(folder, new Set(), tools);
  // NOTE: an `issue-flow` that has the lock without a session is still opening it.
  if (isWorking || (launcher !== null && sessions.length === 0)) {
    return "working";
  }

  try {
    return await endAndDelete(target, flow, launcher, tools);
  } catch {
    // NOTE: what ran there may have ended already, so it cannot be told as untouched.
    return "kept";
  }
}

/**
 * Whether a worktree without a branch is half way through something on one of the topic's.
 * @param place - Where the topic is.
 * @param branches - Those of its PRs.
 * @param programs - How to run git.
 * @returns True if so.
 */
async function isHalfDone(
  place: Place,
  branches: ReadonlyArray<string | null>,
  programs: Programs,
): Promise<boolean> {
  if (place.checkout === null || branches.length === 0) return false;
  const checkout = await readCheckout(place.checkout, programs);
  const left = await Promise.all(
    (checkout?.worktrees ?? [])
      .filter(({ branch }) => branch === null)
      .map(async ({ path }) => leftBranch(path, programs)),
  );

  return left.some((branch) => branch !== null && branches.includes(branch));
}

/** A topic that can be closed. */
interface Closable {
  place: Place;
  /** Its worktree; null without one. */
  target: Target | null;
  /** The branches of its PRs. */
  branches: Array<string | null>;
}

/**
 * Reads a topic again to close it.
 * @param card - The topic, as the page has it.
 * @param read - Reads the repos and this computer.
 * @returns It; null if it is not over, has a PR open, is being started or is not known.
 */
async function closableOf(
  card: Card,
  read: CloseTools["read"],
): Promise<Closable | null> {
  const input = await read();
  const fresh = buildBoard(input).cards.find(({ key }) => key === card.key);
  const place = findPlaces(input).get(card.key);
  const topic = listTopics(input).find(({ key }) => key === card.key)?.topic;
  if (!fresh || !place || !topic) return null;
  if (fresh.reason !== "to-close" && fresh.steps.closed !== true) return null;
  if (input.starting.has(card.key)) return null;
  if (topic.prs.some(({ state }) => state === "OPEN")) return null;

  const { worktree, checkout, repo } = place;
  const merged = topic.prs.filter(({ state }) => state === "MERGED");

  return {
    place,
    branches: topic.prs.map(({ branch }) => branch),
    target:
      worktree === null || checkout === null
        ? null
        : {
            folder: realPath(worktree.path),
            branch: worktree.branch,
            main: checkout,
            id: topic.id,
            issue: topic.issue?.number ?? null,
            merged: { repo, numbers: merged.map((pr) => pr.number) },
          },
  };
}

/**
 * Closes a topic, with nobody else closing it.
 * @param card - The topic, as the page has it.
 * @param tools - What it needs.
 * @returns What stopped it, or null.
 */
async function close(card: Card, tools: Tools): Promise<CloseReason | null> {
  const { programs, times } = tools;
  const closable = await closableOf(card, tools.read);
  if (closable === null) return "kept";
  const { place, target, branches } = closable;
  if (target === null) {
    if (await isHalfDone(place, branches, programs)) return "dirty";
  } else {
    const reason = await removeWorktree(target, place.repo, tools);
    if (reason !== null) return reason;
  }

  // NOTE: the terminals go last: if something failed before, they are there to look at.
  for (const ref of place.workspaces) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time
    if (!(await closeWorkspace(ref, place.id, programs, times))) return "busy";
  }

  return null;
}

/**
 * Closes a topic that is over. While it is being closed, another call gets the same result.
 * @param card - The topic, as the page has it.
 * @param tools - What it needs.
 * @returns What stopped it; null if nothing that is known of it is open. A worktree that was
 *   not found (`hasWorktree` false) was not deleted.
 * @throws Error if its id is not one or, before touching anything, if something needed is
 *   missing; the message is for the user.
 * @example await closeTopic(card, { programs, read, sessionsFolder: folder }) // null
 */
export async function closeTopic(
  card: Card,
  tools: CloseTools,
): Promise<CloseReason | null> {
  assertId(card.id);
  const going = closing.get(card.key);
  if (going !== undefined) return going;

  const started = close(card, {
    processes: systemProcesses(tools.programs),
    signal: (pid, name) => {
      process.kill(pid, name);
    },
    times: TIMES,
    ...tools,
  });

  closing.set(card.key, started);
  try {
    return await started;
  } finally {
    closing.delete(card.key);
  }
}

/**
 * What git ignores in the worktree of a topic and closing it would delete, for the person to
 * confirm. It changes nothing.
 * @param card - The topic, as the page has it.
 * @param tools - How to read and to run git.
 * @returns It; empty if closing would delete no worktree.
 * @throws Error if its id is not one or git cannot tell; the message is for the user.
 * @example (await closePreview(card, { programs, read })).ignored // [".env"]
 */
export async function closePreview(
  card: Card,
  tools: Pick<CloseTools, "programs" | "read">,
): Promise<ClosePreview> {
  assertId(card.id);
  const { programs, read } = tools;
  const target = (await closableOf(card, read))?.target ?? null;
  if (
    target === null ||
    typeof (await currentOf(target, programs)) === "string"
  ) {
    return { ignored: [], more: 0 };
  }

  const preview = await previewOf(target.folder, target.main, programs);
  if (preview === null) throw new Error(messages.close.noPreview);

  return preview;
}
