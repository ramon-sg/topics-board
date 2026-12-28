/** @file Tells whether a process is still the one a session wrote down. */
import { spawnSync } from "node:child_process";
import { basename } from "node:path";

/** A process that is there. */
export interface Process {
  user: number;
  /** When it started, in milliseconds. */
  startedAt: number;
  /** The program, maybe with its path. */
  command: string;
}

/** How `ps` writes a date, and Claude Code too: `Tue Jan  5 10:00:00 2027`, in UTC. */
const DATE = String.raw`[A-Z][a-z]{2} [A-Z][a-z]{2} +\d{1,2} \d{2}:\d{2}:\d{2} \d{4}`;

const START = new RegExp(`^${DATE}$`, "u");

/** A line of `ps`: the pid, the user, the start and the program. */
const LINE = new RegExp(
  String.raw`^\s*(\d+)\s+(\d+)\s+(${DATE})\s+(\S.*?)\s*$`,
  "gmu",
);

/** What `ps` runs with, so it always writes dates the same way. */
const ENV = { PATH: "/usr/bin:/bin", TZ: "UTC", LC_ALL: "C" };

const TIMEOUT_MS = 5000;

/** How far apart the two readings of the same start may be. */
const SLACK_MS = 1000;

/**
 * Whether this user may signal a process. One of another user is not a session of theirs.
 * @param pid - Its id.
 * @returns False if it is not there either.
 */
function isReachable(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

/**
 * Looks for some processes, with one `ps` for all.
 * @param pids - Their ids.
 * @returns Those that are there and this user may signal, by id.
 * @example findProcesses([process.pid]).get(process.pid)?.command
 */
export function findProcesses(pids: readonly number[]): Map<number, Process> {
  // NOTE: a pid out of range would make `ps` fail for all of them.
  const there = pids.filter(isReachable);
  if (there.length === 0) return new Map();
  const { stdout } = spawnSync(
    "ps",
    ["-o", "pid=,uid=,lstart=,comm=", "-p", there.join(",")],
    { env: ENV, encoding: "utf8", timeout: TIMEOUT_MS },
  );

  return new Map(
    [...(stdout ?? "").matchAll(LINE)].map(
      ([, pid, user, start = "", command = ""]) => [
        Number(pid),
        { user: Number(user), startedAt: Date.parse(`${start} UTC`), command },
      ],
    ),
  );
}

/**
 * Whether a process is the one that wrote its start, and not a later one with its pid.
 * Without a start that can be read, it has to be a `claude` of this user.
 * @param found - The process with that pid now.
 * @param written - What was written, of any type.
 * @returns True if so.
 * @example isSameProcess(found, "Tue Jan  5 10:00:00 2027")
 */
export function isSameProcess(found: Process, written: unknown): boolean {
  if (typeof written === "string" && START.test(written)) {
    return Math.abs(Date.parse(`${written} UTC`) - found.startedAt) <= SLACK_MS;
  }

  return (
    found.user === process.getuid?.() && basename(found.command) === "claude"
  );
}
