/**
 * @file What runs in a worktree: which processes can be ended, whether a Claude there is at
 * work, and ending them.
 */
import { homedir } from "node:os";
import { basename, join, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { CmuxTimes } from "./cmux.js";
import { messages } from "./messages.js";
import { isInside, realPath } from "./paths.js";
import type { BoardInput } from "./places.js";
import type { Programs } from "./programs.js";
import { readLive, type LiveSession } from "./sessions.js";
import type { Processes, SystemProcess } from "./system-processes.js";

/** How long things are waited for, in milliseconds. */
export interface CloseTimes extends CmuxTimes {
  /** For the processes to end, after each signal. */
  exitMs: number;
  /** To look for other repos in the worktree; a minute unless said. */
  searchMs?: number;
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
export type Tools = Required<CloseTools>;

/**
 * How Claude Code looks in the list of processes: the program itself, by its name or by the
 * folder of its versions, or what node or bun run. One that only names it, as the hooks of a
 * terminal do for each session, is not one.
 */
const CLAUDE = [
  /^(?:\/(?:(?! \/).)*\/)?claude(?:\.exe)?(?: |$)/u,
  /^\/(?:(?! \/).)*\/claude\/versions\//u,
  /^(?:\/(?:(?! \/).)*\/)?(?:node|bun) .*\/(?:claude|claude-code\/\S+)(?: |$)/u,
];

/** The apps of the Mac: one opened from the worktree is not part of its work. */
const APPS = [
  "/Applications",
  "/System/Applications",
  join(homedir(), "Applications"),
];

/** A terminal that many share: ending its server would end those of other work. */
const SHARED_TERMINAL = /^(?:tmux|screen|zellij)(?![\w-])/iu;

/** The first process of the system. */
export const FIRST_PID = 1;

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

/** What runs in a worktree. */
export interface Running {
  /** All of it, also what must not be ended. */
  inside: SystemProcess[];
  /** Those that can be ended. */
  pids: number[];
  /** Whether this process, or one it comes from, is there. */
  isOwn: boolean;
  /** Every process of the system, and the ids of this one and those it comes from. */
  all: SystemProcess[];
  line: ReadonlySet<number>;
}

/**
 * The processes that would be left without their folder.
 * @param folder - The worktree.
 * @param tools - What lists them.
 * @returns Them, with the list they were found in.
 * @throws Error if they cannot be listed.
 * @example (await runningIn(folder, tools)).pids
 */
export async function runningIn(
  folder: string,
  tools: Tools,
): Promise<Running> {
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

  const [, script] = process.argv;

  return {
    inside,
    pids: inside
      .filter(({ pid, program }) => !line.has(pid) && !isShared(program))
      .map(({ pid }) => pid),
    isOwn:
      isInside(folder, realPath(process.cwd())) ||
      (script !== undefined && isInside(folder, realPath(script))) ||
      inside.some(({ pid }) => line.has(pid)),
    all,
    line,
  };
}

/**
 * The live sessions of a worktree, of its topic or not.
 * @param folder - The worktree.
 * @param pids - The processes that run in it: a session may have been opened elsewhere.
 * @param tools - Where they are.
 * @returns Them.
 * @example sessionsIn(folder, pids, tools).length
 */
export function sessionsIn(
  folder: string,
  pids: number[],
  tools: Tools,
): LiveSession[] {
  return readLive(tools.sessionsFolder).filter(
    ({ pid, cwd }) =>
      pids.includes(pid) || (cwd !== null && isInside(folder, cwd)),
  );
}

/**
 * The processes of a worktree that are a Claude, or that may be since their command cannot be
 * read.
 * @param running - What runs in it.
 * @param folder - The worktree.
 * @param tools - What reads commands.
 * @returns Their ids.
 * @throws Error if the processes cannot be listed.
 */
async function claudesIn(
  running: Running,
  folder: string,
  tools: Tools,
): Promise<number[]> {
  const read = await Promise.all(
    running.inside.map(async ({ pid, program }) => ({
      pid,
      program,
      command: await tools.processes.commandOf(pid),
    })),
  );

  const unread = read.filter(({ command }) => command === null);
  // NOTE: most of those have just ended.
  const now = unread.length > 0 ? await runningIn(folder, tools) : running;

  return read
    .filter(({ pid, program, command }) =>
      command === null
        ? now.inside.some((one) => one.pid === pid)
        : CLAUDE.some((form) => form.test(program) || form.test(command)),
    )
    .map(({ pid }) => pid);
}

/** What was seen right before a signal. */
export interface Look {
  /** Whether a Claude there is at work, or is one nothing is known of. */
  isWorking: boolean;
  /** The live sessions there. */
  sessions: LiveSession[];
}

/**
 * Looks at the sessions of a worktree. Their files are read last, so what follows acts on
 * what they say now.
 * @param folder - The worktree.
 * @param asked - Those already asked to end: they may have taken their file away.
 * @param tools - What lists processes and where the sessions are.
 * @returns What there is.
 * @throws Error if the processes cannot be listed.
 * @example (await lookAt(folder, new Set(), tools)).isWorking
 */
export async function lookAt(
  folder: string,
  asked: ReadonlySet<number>,
  tools: Tools,
): Promise<Look> {
  const running = await runningIn(folder, tools);
  const claudes = await claudesIn(running, folder, tools);
  const pids = running.inside.map(({ pid }) => pid);
  const sessions = sessionsIn(folder, pids, tools);
  const known = new Set(sessions.map(({ pid }) => pid));

  return {
    isWorking:
      sessions.some(({ status }) => status !== "idle") ||
      claudes.some((pid) => !known.has(pid) && !asked.has(pid)),
    sessions,
  };
}

/**
 * Sends a signal.
 * @param pid - To which process.
 * @param name - Which one.
 * @param tools - What sends it.
 */
function send(pid: number, name: NodeJS.Signals, tools: Tools): void {
  try {
    tools.signal(pid, name);
  } catch {
    // NOTE: it ended by itself, or it stays in the list.
  }
}

/**
 * Ends some processes: asks first and, to those that stay, insists. One that comes up
 * meanwhile is asked nothing. The sessions of the worktree are read again before each signal.
 * @param list - Gives those that are still there; it is asked right before each round.
 * @param folder - The worktree.
 * @param tools - What signals, and how long to wait.
 * @returns `left` if one stays; `working` if a session got work, and then no more is sent.
 * @throws What the list throws.
 * @example await endAll(list, folder, tools) // "ended"
 */
export async function endAll(
  list: () => Promise<number[]>,
  folder: string,
  tools: Tools,
): Promise<"ended" | "left" | "working"> {
  const { times } = tools;
  let left = await list();
  const own = new Set(left);
  const asked = new Set<number>();

  for (const name of ["SIGTERM", "SIGKILL"] as const) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each round waits for the one before
    if ((await lookAt(folder, asked, tools)).isWorking) return "working";

    for (const pid of left.filter((one) => own.has(one))) {
      const sessions = sessionsIn(folder, left, tools);
      if (sessions.some(({ status }) => status !== "idle")) return "working";
      asked.add(pid);
      send(pid, name, tools);
    }

    const until = Date.now() + times.exitMs;
    while (left.length > 0 && Date.now() < until) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- it is a pause
      await sleep(times.pollMs);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each look waits for the one before
      left = await list();
    }

    if (left.length === 0) return "ended";
  }

  return "left";
}
