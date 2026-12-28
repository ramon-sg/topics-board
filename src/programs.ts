/**
 * @file Where the programs the panel runs are. It may start at login with a bare `PATH`, or
 * from a terminal of cmux, whose shims only live as long as their session.
 */
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  resolve,
  sep,
} from "node:path";

/** The folder that holds the shims of each cmux session. */
const SHIMS = "cmux-cli-shims";

/** The folders of mise and asdf, which keep one folder per version under `installs`. */
const MANAGERS = ["mise", ".asdf"];

/** The fewest parts of a path from its `installs` on: it, the tool, version and program. */
const AFTER_INSTALLS = 4;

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
 * The shim that stands for a program found in a versioned folder of mise or asdf,
 * `<manager>/installs/<tool>/<version>/…`.
 * @param file - Where it was found.
 * @param env - Its `MISE_DATA_DIR` and `ASDF_DATA_DIR` name other folders of theirs.
 * @returns Where the shim would be; null if the folder is not one of theirs.
 */
function shimOf(file: string, env: NodeJS.ProcessEnv): string | null {
  const parts = file.split(sep);
  const installs = parts.lastIndexOf("installs");
  // NOTE: after `installs` come at least the tool, its version and the program.
  if (installs < 1 || parts.length - installs < AFTER_INSTALLS) return null;
  const manager = parts.slice(0, installs).join(sep);
  const known =
    MANAGERS.includes(basename(manager)) ||
    // NOTE: a person writes them by hand, as with a `/` at the end.
    [env.MISE_DATA_DIR, env.ASDF_DATA_DIR].some(
      (folder) => !!folder && resolve(folder) === manager,
    );

  return known ? join(manager, "shims", basename(file)) : null;
}

/**
 * Finds a program in `PATH` and then in the usual places. Shims of a cmux session and
 * relative entries are skipped. A versioned folder of mise or asdf gives its shim; without
 * one it is only used if there is nothing else, since an upgrade removes it.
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

  let versioned: string | null = null;
  for (const folder of [...inPath, ...knownFolders(name, env)]) {
    if (!isAbsolute(folder)) continue;
    const file = join(folder, name);
    if (!isProgram(file)) continue;
    const shim = shimOf(file, env);
    if (shim === null) return file;
    if (isProgram(shim)) return shim;
    versioned ??= file;
  }

  return versioned;
}

/** The node or bun that runs the panel. */
export interface Runtime {
  file: string;
  isBun: boolean;
}

/** How the panel finds the programs it runs, and the environment they get. */
export interface Programs {
  /** Where a program is, or null. */
  find: (name: string) => string | null;
  env: NodeJS.ProcessEnv;
  runtime: Runtime;
}

/** The one this process runs in. */
const OWN_RUNTIME: Runtime = {
  file: process.execPath,
  isBun: process.versions.bun !== undefined,
};

/**
 * Variables that are not passed on: they make git or `issue-flow` look at another repo, or
 * node and bun load other code.
 */
const NOT_PASSED = [
  "GH_REPO",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "NODE_OPTIONS",
  "BUN_OPTIONS",
];

/**
 * The programs of an environment. What they run is looked for in the usual places too, since
 * the panel may start with a bare `PATH`; nothing asks for a password.
 * @param env - The environment of the panel.
 * @param runtime - What runs the panel. npm is looked for beside it first: a shim would
 *   choose the version of the folder it runs in.
 * @returns How to find them and what to run them with.
 * @example programsOf(process.env).find("git")
 */
export function programsOf(
  env: NodeJS.ProcessEnv,
  runtime: Runtime = OWN_RUNTIME,
): Programs {
  const kept = Object.entries(env).filter(
    ([name]) => !NOT_PASSED.includes(name),
  );

  const npm = join(dirname(runtime.file), "npm");

  return {
    find: (name) =>
      name === "npm" && isProgram(npm) ? npm : findProgram(name, env),
    env: {
      ...Object.fromEntries(kept),
      PATH: [env.PATH, ...knownFolders("gh", env)]
        .filter(Boolean)
        .join(delimiter),
      GIT_TERMINAL_PROMPT: "0",
    },
    runtime,
  };
}
