/**
 * @file Whether the Claude sessions of this computer are at work. Only one that says it is
 * idle can be ended: any other state, or a file that cannot be read, counts as working.
 */
import { readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isObject } from "./json.js";
import { realPath } from "./paths.js";
import { findProcesses, isSameProcess } from "./processes.js";

/** A live session. */
export interface Activity {
  pid: number;
  /** Its real path; null if its file does not say. */
  cwd: string | null;
  idle: boolean;
}

/** The file of a session: Claude Code names it after its process. */
const FILE = /^(\d+)\.json$/u;

/**
 * Reads a JSON file.
 * @param file - Its path.
 * @returns What it has; empty if it cannot be read or is not an object.
 */
function dataIn(file: string): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(readFileSync(file, "utf8"));

    return isObject(data) ? data : {};
  } catch {
    return {};
  }
}

/**
 * Reads what each live session is doing.
 * @param folder - Where their files are, as `sessionsFolder` gives it.
 * @returns Them; none if there is no such folder.
 * @throws Error if the folder cannot be read.
 * @example readActivity(sessionsFolder(process.env)).every(({ idle }) => idle)
 */
export function readActivity(folder: string): Activity[] {
  let files: string[];
  try {
    files = readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }

  const written = files
    .filter((file) => file.endsWith(".json"))
    .map((file) => {
      const { pid, cwd, status, procStart } = dataIn(join(folder, file));

      return {
        pid: typeof pid === "number" ? pid : Number(FILE.exec(file)?.[1] ?? 0),
        cwd: typeof cwd === "string" && isAbsolute(cwd) ? realPath(cwd) : null,
        idle: status === "idle",
        procStart,
      };
    })
    .filter(({ pid }) => Number.isInteger(pid) && pid > 0);

  const processes = findProcesses(written.map(({ pid }) => pid));

  return written
    .filter(({ pid, procStart }) => {
      const start = processes.get(pid);

      return start !== undefined && isSameProcess(start, procStart);
    })
    .map(({ pid, cwd, idle }) => ({ pid, cwd, idle }));
}
