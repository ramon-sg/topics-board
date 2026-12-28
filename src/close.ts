/**
 * @file Closes a topic that is over: ends what runs in its worktree, has `issue-flow` delete
 * it and closes its terminal. Whatever could lose work, or is not certain, stops it and is
 * told; it is looked at before touching anything and again right before deleting.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { readActivity, type Activity } from "./activity.js";
import { buildBoard, type Card } from "./board.js";
import { closeWorkspace, CMUX_TIMES, type CmuxTimes } from "./cmux.js";
import { issueFlow, type IssueFlow } from "./issue-flow.js";
import { isDirty, isUnpushed, leftBranch, type MergedPrs } from "./loss.js";
import { messages } from "./messages.js";
import { isInside, realPath } from "./paths.js";
import {
  findPlaces,
  listTopics,
  type BoardInput,
  type Place,
} from "./places.js";
import type { Programs } from "./programs.js";
import { run } from "./run.js";
import {
  systemProcesses,
  type Processes,
  type SystemProcess,
} from "./system-processes.js";
import { assertId } from "./terminal.js";
import { readCheckout, type Checkout, type Worktree } from "./worktrees.js";

/** Why a topic was not closed, or not all of it. */
export type CloseReason =
  /** It has changes in no commit, or something of git half done; nothing was deleted. */
  | "dirty"
  /** It has commits that are not on GitHub, or that is not known; nothing was deleted. */
  | "unpushed"
  /** Someone locked its worktree by hand; nothing was touched. */
  | "locked"
  /** The panel runs in its worktree; nothing was touched. */
  | "own"
  /** A Claude session there is at work; nothing was touched. */
  | "working"
  /** Its worktree and its terminal are still there. */
  | "kept"
  /** Its worktree is gone, and its terminal may be open. */
  | "busy";

/** How long things are waited for, in milliseconds. */
export interface CloseTimes extends CmuxTimes {
  /** For the processes to end, after each signal. */
  exitMs: number;
}

/** What closing needs. */
export interface CloseTools {
  programs: Programs;
  /** Reads the repos and this computer again. */
  read: () => Promise<BoardInput>;
  /** Where the sessions of Claude are, as `sessionsFolder` gives it. */
  sessionsFolder: string;
  processes?: Processes;
  /** Sends a signal; it may fail if the process is gone. */
  signal?: (pid: number, name: NodeJS.Signals) => void;
  times?: CloseTimes;
}

/** The tools, whole. */
type Tools = Required<CloseTools>;

/** The worktree to delete, as it was found. */
interface Target {
  folder: string;
  branch: string | null;
  /** The main checkout of its repo. */
  main: string;
  merged: MergedPrs;
}

const TIMES: CloseTimes = { ...CMUX_TIMES, exitMs: 5000 };

/** `prune` also stops the containers of the worktree and asks GitHub. */
const PRUNE_LIMITS = { timeoutMs: 600_000, maxBytes: 4_000_000 };

/** The lock of a Claude session, which ends with the process that set it. */
const SESSION_LOCK = /^claude session\b.*?\b(\d+)\)?$/u;

/** What the process that set such a lock runs. */
const LOCK_OWNER = /issue-flow|claude/iu;

/** The apps of the Mac: one opened from the worktree is not part of its work. */
const APPS = [
  "/Applications",
  "/System/Applications",
  join(homedir(), "Applications"),
];

/** A terminal that many share: ending its server would end those of other work. */
const SHARED_TERMINAL = /^(?:tmux|screen|zellij)(?![\w-])/iu;

/** The first process of the system. */
const FIRST_PID = 1;

/** The topics being closed, by key. */
const closing = new Map<string, Promise<CloseReason | null>>();

/**
 * Whether a program serves more than one worktree.
 * @param program - Its path or its name.
 * @returns True if it must not be ended.
 */
function isShared(program: string): boolean {
  return (
    APPS.some((folder) => program.startsWith(`${folder}${sep}`)) ||
    SHARED_TERMINAL.test(basename(program))
  );
}

/**
 * This process and those it comes from.
 * @param all - The processes there are.
 * @returns Their ids.
 */
function ownLine(all: SystemProcess[]): Set<number> {
  const parents = new Map(all.map(({ pid, ppid }) => [pid, ppid]));
  const line = new Set([process.pid]);
  // NOTE: a Set also goes through what is added to it meanwhile.
  for (const pid of line) {
    const parent = parents.get(pid) ?? 0;
    if (parent > 0) line.add(parent);
  }

  return line;
}

/**
 * The processes that would be left without their folder.
 * @param folder - The worktree.
 * @param tools - What lists them.
 * @returns Those that can be ended, and whether this one or one it comes from is there.
 * @throws Error if they cannot be listed.
 */
async function runningIn(
  folder: string,
  tools: Tools,
): Promise<{ pids: number[]; isOwn: boolean }> {
  let all: SystemProcess[];
  try {
    all = await tools.processes.list();
  } catch {
    throw new Error(messages.close.noProcesses);
  }

  const line = ownLine(all);
  const user = process.getuid?.();
  const inside = all.filter(
    ({ pid, uid, cwd }) =>
      pid > FIRST_PID &&
      uid === user &&
      cwd !== null &&
      isInside(folder, realPath(cwd)),
  );

  return {
    pids: inside
      .filter(({ pid, program }) => !line.has(pid) && !isShared(program))
      .map(({ pid }) => pid),
    isOwn:
      isInside(folder, realPath(process.cwd())) ||
      inside.some(({ pid }) => line.has(pid)),
  };
}

/**
 * The live sessions of a worktree, of its topic or not.
 * @param folder - The worktree.
 * @param pids - The processes that run in it: a session may have been opened elsewhere.
 * @param tools - Where they are.
 * @returns Them.
 */
function sessionsIn(folder: string, pids: number[], tools: Tools): Activity[] {
  return readActivity(tools.sessionsFolder).filter(
    ({ pid, cwd }) =>
      pids.includes(pid) || (cwd !== null && isInside(folder, cwd)),
  );
}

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
 * What keeps the worktree from being deleted without losing anything.
 * @param target - It.
 * @param programs - How to run git and gh.
 * @returns The reason, or null.
 */
async function obstacleOf(
  target: Target,
  programs: Programs,
): Promise<CloseReason | null> {
  const current = await currentOf(target, programs);
  if (typeof current === "string") return current;
  const { checkout, worktree } = current;
  if (worktree.lock !== null && !SESSION_LOCK.test(worktree.lock)) {
    return "locked";
  }

  if (await isDirty(worktree.path, checkout, programs)) return "dirty";

  return (await isUnpushed(worktree, target.merged, programs))
    ? "unpushed"
    : null;
}

/**
 * Ends what runs in the worktree: asks first and, to those that stay, insists. One that
 * comes up meanwhile is asked nothing, and keeps the worktree.
 * @param folder - The worktree.
 * @param tools - What lists and signals.
 * @returns Whether nothing is left.
 * @throws Error if the processes cannot be listed.
 */
async function endAll(folder: string, tools: Tools): Promise<boolean> {
  const { signal, times } = tools;
  let left = (await runningIn(folder, tools)).pids;
  const asked = new Set(left);

  for (const name of ["SIGTERM", "SIGKILL"] as const) {
    for (const pid of left.filter((one) => asked.has(one))) {
      try {
        signal(pid, name);
      } catch {
        // NOTE: it ended by itself, or it stays in the list.
      }
    }

    const until = Date.now() + times.exitMs;
    while (left.length > 0 && Date.now() < until) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- it is a pause
      await sleep(times.pollMs);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each look waits for the one before
      left = (await runningIn(folder, tools)).pids;
    }
  }

  return left.length === 0;
}

/**
 * Takes away the lock of a session that is gone. The `issue-flow` that opened it runs in the
 * main checkout and takes it away itself when Claude ends, so it is given time.
 * @param target - The worktree.
 * @param tools - What looks at processes and how long to wait.
 * @returns Whether it is not locked now. The lock of a live session, or of a person, stays.
 */
async function releaseLock(target: Target, tools: Tools): Promise<boolean> {
  const { programs, processes, times } = tools;
  const until = Date.now() + times.exitMs;

  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each look waits for the one before
    const current = await currentOf(target, programs);
    if (typeof current === "string") return false;
    const { lock, path } = current.worktree;
    if (lock === null) return true;
    const pid = SESSION_LOCK.exec(lock)?.[1];
    if (pid === undefined) return false;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each look waits for the one before
    const command = await processes.commandOf(Number(pid));
    if (command === null || !LOCK_OWNER.test(command)) {
      const git = programs.find("git") ?? "git";
      // oxlint-disable-next-line eslint/no-await-in-loop -- it ends the loop
      const { code } = await run(git, ["worktree", "unlock", path], {
        cwd: target.main,
        env: programs.env,
        ...PRUNE_LIMITS,
      });

      return code === 0;
    }

    if (Date.now() >= until) return false;
    // oxlint-disable-next-line eslint/no-await-in-loop -- it is a pause
    await sleep(times.pollMs);
  }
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
 * @param tools - What it needs.
 * @returns What stopped it, or null if it is gone.
 * @throws Error if the processes cannot be listed.
 */
async function endAndDelete(
  target: Target,
  flow: IssueFlow,
  tools: Tools,
): Promise<CloseReason | null> {
  const { programs } = tools;
  const { folder } = target;
  if (!(await endAll(folder, tools))) return "kept";
  if (!(await releaseLock(target, tools))) return "kept";
  const lost = await obstacleOf(target, programs);
  if (lost !== null) return lost;
  const { pids: late } = await runningIn(folder, tools);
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
  const obstacle = await obstacleOf(target, programs);
  if (obstacle !== null) return obstacle;
  const flow = await issueFlow(repo, main, programs);
  if ("problem" in flow) throw new Error(flow.problem);

  // NOTE: the last thing before the signals, since a session may be given work any time.
  const { pids } = await runningIn(folder, tools);
  if (sessionsIn(folder, pids, tools).some(({ idle }) => !idle)) {
    return "working";
  }

  try {
    return await endAndDelete(target, flow, tools);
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

/**
 * Closes a topic, with nobody else closing it.
 * @param card - The topic, as the page has it.
 * @param tools - What it needs.
 * @returns What stopped it, or null.
 */
async function close(card: Card, tools: Tools): Promise<CloseReason | null> {
  const { programs, times } = tools;
  const input = await tools.read();
  const fresh = buildBoard(input).cards.find(({ key }) => key === card.key);
  const place = findPlaces(input).get(card.key);
  if (fresh === undefined || place === undefined) return "kept";

  if (fresh.reason !== "to-close" && fresh.steps.closed !== true) return "kept";
  const { worktree } = place;
  const prs =
    listTopics(input).find(({ key }) => key === card.key)?.topic.prs ?? [];

  if (worktree === null) {
    const branches = prs.map(({ branch }) => branch);
    if (await isHalfDone(place, branches, programs)) return "dirty";
  } else {
    const merged = prs.filter(({ state }) => state === "MERGED");
    const target = {
      folder: realPath(worktree.path),
      branch: worktree.branch,
      main: place.checkout ?? "",
      merged: { repo: place.repo, numbers: merged.map((pr) => pr.number) },
    };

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
