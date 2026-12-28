/**
 * @file Tells whether a process is still the one a session wrote down. In doubt it is: taking
 * a live session for a dead one could open its topic twice, or close it under someone.
 */
import { spawnSync } from "node:child_process";

/** When a process started, in milliseconds; null if `ps` could not say. */
export type Start = number | null;

/** How `ps` writes a date, and Claude Code too: `Tue Jan  5 10:00:00 2027`, in UTC. */
const DATE = String.raw`[A-Z][a-z]{2} [A-Z][a-z]{2} +\d{1,2} \d{2}:\d{2}:\d{2} \d{4}`;

const START = new RegExp(`^${DATE}$`, "u");

/** A line of `ps`: the pid and the start. */
const LINE = new RegExp(String.raw`^\s*(\d+)\s+(${DATE})\s*$`, "gmu");

/** What `ps` runs with, so it always writes dates the same way. */
const ENV = { PATH: "/usr/bin:/bin", TZ: "UTC", LC_ALL: "C" };

const TIMEOUT_MS = 5000;

/** How far apart the two readings of the same start may be. */
const SLACK_MS = 1000;

/** What the time zones differ in: whole quarters of an hour. */
const QUARTER_MS = 900_000;

/** The time zone farthest from UTC: 14 hours. */
const FARTHEST_MS = 50_400_000;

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
 * @param ps - The program that lists them.
 * @returns When each one that is there and is the user's started, by id. If `ps` fails, or
 *   lists none, all of them are given without their start.
 * @example findProcesses([process.pid]).has(process.pid) // true
 */
export function findProcesses(
  pids: readonly number[],
  ps = "ps",
): Map<number, Start> {
  // NOTE: a pid out of range would make `ps` fail for all of them.
  const there = pids.filter(isReachable);
  if (there.length === 0) return new Map();
  const { status, stdout } = spawnSync(
    ps,
    ["-o", "pid=,lstart=", "-p", there.join(",")],
    { env: ENV, encoding: "utf8", timeout: TIMEOUT_MS },
  );

  // NOTE: the status is null if it did not start, or a signal or the time limit ended it.
  const lines = status === 0 ? [...stdout.matchAll(LINE)] : [];

  return lines.length === 0
    ? new Map(there.map((pid) => [pid, null]))
    : new Map(
        lines.map(([, pid, start = ""]) => [
          Number(pid),
          Date.parse(`${start} UTC`),
        ]),
      );
}

/**
 * Whether a process is the one that wrote its start, and not a later one with its pid.
 * @param start - When the process with that pid now started.
 * @param written - What was written, of any type.
 * @returns False only if both are known and no time zone explains the difference.
 * @example isSameProcess(start, "Tue Jan  5 10:00:00 2027")
 */
export function isSameProcess(start: Start, written: unknown): boolean {
  if (start === null) return true;
  if (typeof written !== "string" || !START.test(written)) return true;
  const difference = Math.abs(Date.parse(`${written} UTC`) - start);
  if (Number.isNaN(difference)) return true;
  const rest = difference % QUARTER_MS;

  return (
    difference <= FARTHEST_MS + SLACK_MS &&
    Math.min(rest, QUARTER_MS - rest) <= SLACK_MS
  );
}
