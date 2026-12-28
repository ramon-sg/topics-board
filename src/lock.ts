/**
 * @file A lock between processes: a folder with the `pid` of its owner. It behaves as the one
 * of `issue-flow`, which takes the same lock to write `board.json`.
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

/** How old a lock without a pid must be to count as left by a process that died at once. */
const NO_PID_MS = 10_000;

/** Tries to take a lock: after removing a dead one, or after losing one to another run. */
const ATTEMPTS = 4;

/**
 * Whether a process is there.
 * @param pid - Its id.
 * @returns True if it is, even if it belongs to another user.
 * @example alive(process.pid) // true
 */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Whether nobody holds a lock: its process is gone, or it has no pid and is some seconds old.
 * @param lock - The folder.
 * @returns True if so; false if it is held, or is not there or goes away while looked at.
 */
function isDead(lock: string): boolean {
  const pidFile = join(lock, "pid");

  try {
    if (!existsSync(pidFile)) {
      return Date.now() - statSync(lock).mtimeMs > NO_PID_MS;
    }

    const owner = Number(readFileSync(pidFile, "utf8").trim());

    return Number.isInteger(owner) && owner > 0 && !alive(owner);
  } catch {
    return false;
  }
}

/**
 * Removes a dead lock. It is renamed to a name of its own first, which only one run manages,
 * and looked at again there: between seeing it dead and renaming it, another run may have
 * taken it over, and that lock is given back.
 * @param lock - The folder.
 * @returns False if it was held after all.
 */
function removeDead(lock: string): boolean {
  const aside = `${lock}.dead-${process.pid}-${randomUUID()}`;

  try {
    renameSync(lock, aside);
  } catch {
    // NOTE: another run renamed it first; the next attempt sees what is there now.
    return true;
  }

  if (!isDead(aside)) {
    try {
      renameSync(aside, lock);
    } catch {
      // NOTE: a third run took the name meanwhile; this one does not take it either way.
    }

    return false;
  }

  rmSync(aside, { recursive: true, force: true });

  return true;
}

/**
 * Puts this process in a folder as its owner, never over another pid, so only one run gets
 * a folder.
 * @param lock - The folder.
 * @returns `taken`; `gone` if the folder was removed meanwhile; `held` if another owns it.
 */
function claim(lock: string): "taken" | "gone" | "held" {
  try {
    writeFileSync(join(lock, "pid"), `${process.pid}\n`, { flag: "wx" });

    return "taken";
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;

    return code === "ENOENT" ? "gone" : "held";
  }
}

/**
 * Takes a lock without waiting. A lock of a process that is gone is taken over, and so is
 * one without a pid that is some seconds old (its process died before writing it).
 * @param lock - The folder; its parent must exist.
 * @returns True if it was taken, false if another process holds it.
 * @example tryLock("/home/ana/.config/agent-kitchen/board.json.lock")
 */
export function tryLock(lock: string): boolean {
  const pidFile = join(lock, "pid");
  // NOTE: whether the folder this run made was taken from under it before it had its pid.
  let lost = false;

  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    try {
      mkdirSync(lock);
    } catch {
      // NOTE: a folder without a pid after losing one may be it, given back.
      if (!lost || existsSync(pidFile)) {
        if (!isDead(lock) || !removeDead(lock)) return false;
        continue;
      }
    }

    const claimed = claim(lock);
    if (claimed !== "gone") return claimed === "taken";
    lost = true;
  }

  return false;
}
