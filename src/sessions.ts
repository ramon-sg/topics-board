/**
 * @file The Claude sessions open on this computer. Claude Code writes one file for each, in
 * a format of its own that may change: whatever is not as expected is skipped.
 */
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { isObject } from "./json.js";
import { findProcesses, isSameProcess, type Start } from "./processes.js";

/** A session whose process is there. */
export interface Session {
  /** Its folder, by its real path. */
  cwd: string;
  /** Empty if it has none. */
  name: string;
  /** Its id in claude.ai, if it can be opened from there. */
  remoteId: string | null;
  /** Whether it stopped to ask something. */
  waiting: boolean;
  /** In milliseconds. */
  startedAt: number;
}

/** An id that can go in a link. */
const REMOTE_ID = /^session_[\w-]+$/u;

/**
 * Where Claude Code keeps the files of its sessions.
 * @param env - Its `CLAUDE_CONFIG_DIR` and `HOME` are used.
 * @returns Its path, which may not be there.
 * @example sessionsFolder({ HOME: "/home/ana" }) // "/home/ana/.claude/sessions"
 */
export function sessionsFolder(env: NodeJS.ProcessEnv): string {
  const claude =
    env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), ".claude");

  return join(claude, "sessions");
}

/**
 * The real path of a folder, as git gives those of its worktrees.
 * @param path - It may go through symlinks.
 * @returns It, or the same path if it is not there.
 */
function realFolder(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The file of a session, before looking for its process. */
interface Written {
  pid: number;
  procStart: unknown;
  session: Session;
}

/**
 * Reads the file of a session.
 * @param file - Where it is.
 * @returns What it says; null if it is not as expected.
 */
function writtenIn(file: string): Written | null {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }

  if (!isObject(data)) return null;
  const { pid, cwd, name, startedAt, status, bridgeSessionId } = data;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
    return null;
  }

  if (typeof cwd !== "string" || !isAbsolute(cwd)) return null;
  if (typeof startedAt !== "number") return null;
  const remote = typeof bridgeSessionId === "string" ? bridgeSessionId : "";

  return {
    pid,
    procStart: data.procStart,
    session: {
      cwd: realFolder(cwd),
      name: typeof name === "string" ? name : "",
      remoteId: REMOTE_ID.test(remote) ? remote : null,
      waiting: status === "waiting",
      startedAt,
    },
  };
}

/**
 * Whether the process of a session is still there.
 * @param written - What its file says.
 * @param processes - When those there are started, by id.
 * @returns False if another process has its pid now.
 */
function isAlive(
  written: Written,
  processes: ReadonlyMap<number, Start>,
): boolean {
  const start = processes.get(written.pid);

  return start !== undefined && isSameProcess(start, written.procStart);
}

/**
 * Reads the sessions of this computer.
 * @param folder - Where their files are, as `sessionsFolder` gives it.
 * @param ps - The program that lists the processes.
 * @returns Those whose process is there or, in doubt, may be.
 * @example readSessions(sessionsFolder(process.env))
 */
export function readSessions(folder: string, ps?: string): Session[] {
  let files: string[];
  try {
    files = readdirSync(folder);
  } catch {
    return [];
  }

  const written = files
    .filter((file) => file.endsWith(".json"))
    .flatMap((file) => writtenIn(join(folder, file)) ?? []);

  const processes = findProcesses(
    written.map(({ pid }) => pid),
    ps,
  );

  return written
    .filter((one) => isAlive(one, processes))
    .map(({ session }) => session);
}
