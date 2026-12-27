/**
 * @file Where the programs the panel runs are. It may start at login with a bare `PATH`, or
 * from a terminal of cmux, whose shims only live as long as their session.
 */
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, sep } from "node:path";

/** The folder that holds the shims of each cmux session. */
const SHIMS = "cmux-cli-shims";

/**
 * Where programs are usually installed, for when `PATH` does not say.
 * @param name - The program.
 * @param env - The environment, which says where the home is.
 * @returns The folders, in the order they are looked in.
 * @example knownFolders("gh", { HOME: "/home/ana" })
 */
export function knownFolders(name: string, env: NodeJS.ProcessEnv): string[] {
  const home = env.HOME || homedir();
  const folders = [
    "/opt/homebrew/bin",
    join(home, ".local", "bin"),
    join(home, ".bun", "bin"),
    "/usr/local/bin",
  ];

  return name === "cmux"
    ? [...folders, "/Applications/cmux.app/Contents/Resources/bin"]
    : folders;
}

/**
 * Whether a path is a file that can be run.
 * @param file - The path.
 * @returns True if it is.
 */
function isProgram(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);

    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Finds a program in `PATH` and then in the usual places. Shims of a cmux session and
 * relative entries are skipped.
 * @param name - What it is called on disk.
 * @param env - Its `PATH` and `HOME` are used.
 * @returns Its path as found, not where its symlinks lead, which may change with each
 *   version; null if there is none.
 * @example findProgram("claude", process.env)
 */
export function findProgram(
  name: string,
  env: NodeJS.ProcessEnv,
): string | null {
  const inPath = (env.PATH ?? "")
    .split(delimiter)
    .filter((folder) => !folder.split(sep).includes(SHIMS));

  const found = [...inPath, ...knownFolders(name, env)]
    .filter((folder) => isAbsolute(folder))
    .map((folder) => join(folder, name))
    .find((file) => isProgram(file));

  return found ?? null;
}
