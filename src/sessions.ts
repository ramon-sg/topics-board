/**
 * @file The Claude sessions open on this computer. Claude Code writes one file for each, in
 * a format of its own that may change: whatever is not as expected is skipped.
 */
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { isObject } from "./json.js";
import { realPath } from "./paths.js";
import { findProcesses, isSameProcess } from "./processes.js";

/** A session whose process is there. */
export interface LiveSession {
  pid: number;
  /** Its folder, by its real path; null if its file does not say. */
  cwd: string | null;
  /** What it says it is doing: `idle`, `busy` or `waiting`; null if it does not say. */
  status: string | null;
}

/** One whose file is as expected. Its pid is only for the server. */
export interface Session extends LiveSession {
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

/** The name of the file of a session: the pid. */
const PID_FILE = /^(\d+)\.json$/u;

/** An id that can go in a link. */
const REMOTE_ID = /^session_[\w-]+$/u;

/** What says where Claude Code keeps its things, if it is not `~/.claude`. */
export const CLAUDE_VARIABLE = "CLAUDE_CONFIG_DIR";

/**
 * Where Claude Code keeps its things.
 * @param env - Its `CLAUDE_CONFIG_DIR` and `HOME` are used. A relative one is ignored: it says
 *   a different folder in each place.
 * @returns The path, which may not be there.
 * @example claudeFolder({ HOME: "/home/ana" }) // "/home/ana/.claude"
 */
export function claudeFolder(env: NodeJS.ProcessEnv): string {
  const written = env[CLAUDE_VARIABLE] ?? "";

  return isAbsolute(written) ? written : join(env.HOME || homedir(), ".claude");
}

/**
 * Where Claude Code keeps the files of its sessions.
 * @param env - Its `CLAUDE_CONFIG_DIR` and `HOME` are used.
 * @returns Its path, which may not be there.
 * @example sessionsFolder({ HOME: "/home/ana" }) // "/home/ana/.claude/sessions"
 */
export function sessionsFolder(env: NodeJS.ProcessEnv): string {
  return join(claudeFolder(env), "sessions");
}

/** The file of a live session, whatever it says. */
interface Written {
  pid: number;
  procStart: unknown;
  /** Null if it does not say. */
  cwd: string | null;
  status: string | null;
  data: Record<string, unknown>;
}

/**
 * Reads the file of a session.
 * @param folder - Where it is.
 * @param file - Its name, which is the pid: it counts if the text does not give it.
 * @returns What it says; null if no process is known for it.
 */
function writtenIn(folder: string, file: string): Written | null {
  let data: unknown = null;
  try {
    data = JSON.parse(readFileSync(join(folder, file), "utf8"));
  } catch {
    // NOTE: it may be half written, and its process be there all the same.
  }

  const known = isObject(data) ? data : {};
  const { cwd, status, procStart } = known;
  const pid =
    typeof known.pid === "number"
      ? known.pid
      : Number(PID_FILE.exec(file)?.[1] ?? 0);

  if (!Number.isInteger(pid) || pid <= 0) return null;

  return {
    pid,
    procStart,
    cwd: typeof cwd === "string" && isAbsolute(cwd) ? realPath(cwd) : null,
    status: typeof status === "string" ? status : null,
    data: known,
  };
}

/**
 * Reads the files whose process is there or, in doubt, may be.
 * @param folder - Where they are.
 * @param ps - The program that lists the processes.
 * @returns Them; none if there is no such folder.
 * @throws Error if the folder cannot be read.
 */
function readWritten(folder: string, ps?: string): Written[] {
  let files: string[];
  try {
    // NOTE: sorted, because Bun gives them as the disk has them.
    files = readdirSync(folder).toSorted();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }

  const written = files
    .filter((file) => file.endsWith(".json"))
    .flatMap((file) => writtenIn(folder, file) ?? []);

  const processes = findProcesses(
    written.map(({ pid }) => pid),
    ps,
  );

  return written.filter(({ pid, procStart }) => {
    const start = processes.get(pid);

    return start !== undefined && isSameProcess(start, procStart);
  });
}

/**
 * Every live session, also those whose file cannot be read whole: what is about to end one
 * has to know.
 * @param folder - Where their files are, as `sessionsFolder` gives it.
 * @param ps - The program that lists the processes.
 * @returns Them; none if there is no such folder.
 * @throws Error if the folder cannot be read.
 * @example readLive(sessionsFolder(process.env)).every(({ status }) => status === "idle")
 */
export function readLive(folder: string, ps?: string): LiveSession[] {
  return readWritten(folder, ps).map(({ pid, cwd, status }) => ({
    pid,
    cwd,
    status,
  }));
}

/**
 * Reads the sessions of this computer, for the board.
 * @param folder - Where their files are, as `sessionsFolder` gives it.
 * @param ps - The program that lists the processes.
 * @returns Those whose process is there or, in doubt, may be; without the files that do not
 *   say where or since when.
 * @example readSessions(sessionsFolder(process.env))
 */
export function readSessions(folder: string, ps?: string): Session[] {
  let written: Written[];
  try {
    written = readWritten(folder, ps);
  } catch {
    return [];
  }

  return written.flatMap(({ pid, cwd, status, data }) => {
    const { name, startedAt, bridgeSessionId: remote } = data;
    if (cwd === null || typeof startedAt !== "number") return [];
    const isRemote = typeof remote === "string" && REMOTE_ID.test(remote);

    return {
      pid,
      cwd,
      name: typeof name === "string" ? name : "",
      remoteId: isRemote ? remote : null,
      status,
      waiting: status === "waiting",
      startedAt,
    };
  });
}
