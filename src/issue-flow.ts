/**
 * @file The `issue-flow` of each repo, at the version its `.agents/runner.json` pins. It is
 * installed once in a folder of the panel and run from there: `npx` and `bun x` in a checkout
 * would let its `.npmrc` or `bunfig.toml` decide which code runs.
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  lutimesSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { homeOf } from "./config.js";
import { isObject } from "./json.js";
import { messages } from "./messages.js";
import type { Programs } from "./programs.js";
import { run } from "./run.js";

/** How to run `issue-flow`: a program and the arguments that go before its own. */
export interface IssueFlow {
  file: string;
  args: string[];
  /** The one that is pinned. */
  version: string;
}

/** It cannot be run. */
export interface FlowProblem {
  /** What happens and what to do, for the user. */
  problem: string;
}

/** The scope of the package, which a user may have pointed to another registry. */
const SCOPE = "@ramon-sg";

const PACKAGE = `${SCOPE}/issue-flow`;

/** The only place it is installed from. */
const REGISTRY = "https://registry.npmjs.org/";

/** The first version whose topics the panel can read. */
const OLDEST = "0.10.0";

/** An exact version, and nothing else: it goes in a command and in a path. */
const EXACT =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;

const LIMITS = { timeoutMs: 120_000, maxBytes: 4_000_000 };

const GIT_LIMITS = { timeoutMs: 10_000, maxBytes: 1_000_000 };

/** Where a repo pins its tools. */
const RUNNER = ".agents/runner.json";

/** Only the user's. */
const OWN_FOLDER = 0o700;

/** The permissions that let others write. */
const OTHERS_WRITE = 0o022;

/** The name of an install that is not finished, or that was put aside. */
const TEMPORARY = /^\.\d.*-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

/** The settings of bun beside each install: they replace those of any project. */
const BUN_SETTINGS = "bunfig.toml";

/** How long a failed install is not tried again: each try may take long. */
const FAILED_MS = 300_000;

/** When each install failed in this process, by its folder. */
const failures = new Map<string, number>();

/** The installs going on in this process, by their folder. */
const installing = new Map<string, Promise<boolean>>();

/**
 * Whether a version comes before another. What follows a hyphen is ignored.
 * @param version - An exact version.
 * @param first - The other one.
 * @returns True if so.
 * @example isBefore("0.9.1", "0.10.0") // true
 */
export function isBefore(version: string, first: string): boolean {
  const [mine, oldest] = [version, first].map((one) =>
    (one.split("-")[0] ?? "").split(".").map(Number),
  );

  const index = (mine ?? []).findIndex((part, at) => part !== oldest?.[at]);

  return index !== -1 && (mine?.[index] ?? 0) < (oldest?.[index] ?? 0);
}

/**
 * The version a `runner.json` pins.
 * @param repo - The name of its repo, for the user.
 * @param text - What it has.
 * @returns The version, or what is wrong. Its `runner` does not matter here.
 */
function versionIn(
  repo: string,
  text: string,
): { version: string } | FlowProblem {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { problem: messages.repos.badRunner(repo) };
  }

  const tools = isObject(data) ? data.tools : undefined;
  const version = isObject(tools) ? tools[PACKAGE] : undefined;
  if (typeof version !== "string" || !EXACT.test(version)) {
    return { problem: messages.repos.badRunner(repo) };
  }

  return isBefore(version, OLDEST)
    ? { problem: messages.repos.oldFlow(repo, version, OLDEST) }
    : { version };
}

/**
 * Whether `git pull` would bring a version that can be used: the branch lacks commits of the
 * one it follows, as far as git knows, and the file there is good and not changed here.
 * @param repo - Its name.
 * @param path - Its checkout.
 * @param programs - How to find and run git.
 * @returns False also if git cannot tell.
 */
async function isBehind(
  repo: string,
  path: string,
  programs: Programs,
): Promise<boolean> {
  const git = programs.find("git");
  if (git === null) return false;
  const [status, missing, file] = await Promise.all(
    [
      ["status", "--porcelain", "--", RUNNER],
      ["rev-list", "--count", "HEAD..@{upstream}"],
      ["show", `@{upstream}:${RUNNER}`],
    ].map(async (args) =>
      run(git, args, { cwd: path, env: programs.env, ...GIT_LIMITS }),
    ),
  );

  return (
    status?.code === 0 &&
    status.stdout.trim() === "" &&
    missing?.code === 0 &&
    Number(missing.stdout) > 0 &&
    file?.code === 0 &&
    "version" in versionIn(repo, file.stdout)
  );
}

/**
 * The version a repo pins.
 * @param repo - Its name, for the user.
 * @param path - Its checkout.
 * @param programs - How to find and run git.
 * @returns The version, or what is wrong.
 */
async function pinnedVersion(
  repo: string,
  path: string,
  programs: Programs,
): Promise<{ version: string } | FlowProblem> {
  const file = join(path, RUNNER);
  let found: { version: string } | FlowProblem = {
    problem: messages.repos.noRunner(repo),
  };

  try {
    found = versionIn(repo, readFileSync(file, "utf8"));
  } catch {
    if (existsSync(file)) found = { problem: messages.repos.badRunner(repo) };
  }

  if ("version" in found) return found;

  return (await isBehind(repo, path, programs))
    ? { problem: messages.repos.behind(repo) }
    : found;
}

/**
 * A folder of the panel in the cache of the user.
 * @param env - Its `XDG_CACHE_HOME`, if it is absolute, and `HOME` are used.
 * @param name - What it is for.
 * @returns Its path.
 * @example cacheFolder({ HOME: "/home/ana" }, "x") // "/home/ana/.cache/topics-board/x"
 */
export function cacheFolder(env: NodeJS.ProcessEnv, name: string): string {
  const xdg = env.XDG_CACHE_HOME;
  const cache =
    xdg !== undefined && isAbsolute(xdg) ? xdg : join(homeOf(env), ".cache");

  return join(cache, "topics-board", name);
}

/**
 * The program inside an install.
 * @param folder - The install.
 * @returns Its path.
 */
function cliOf(folder: string): string {
  return join(folder, "node_modules", PACKAGE, "bundle", "cli.js");
}

/**
 * A name for something that is not an install yet, beside the installs.
 * @param cache - The folder with them.
 * @param version - What it is of.
 * @returns A path nobody else uses.
 */
function temporaryIn(cache: string, version: string): string {
  return join(cache, `.${version}-${randomUUID()}`);
}

/**
 * Whether a folder is a real one that only the user can write in.
 * @param folder - Its path. A link is not one, wherever it leads.
 * @returns False if it is not there either.
 */
function isOwnFolder(folder: string): boolean {
  const stat = lstatSync(folder, { throwIfNoEntry: false });

  return (
    stat !== undefined &&
    stat.isDirectory() &&
    stat.uid === process.getuid?.() &&
    (stat.mode & OTHERS_WRITE) === 0
  );
}

/**
 * Makes a folder of the panel if it is not there.
 * @param cache - Its path, as `cacheFolder` gives it.
 * @returns Whether it and the one it is in are only the user's.
 * @example isSafeCache(cacheFolder(process.env, "issue-flow"))
 */
export function isSafeCache(cache: string): boolean {
  try {
    mkdirSync(cache, { recursive: true, mode: OWN_FOLDER });

    return isOwnFolder(dirname(cache)) && isOwnFolder(cache);
  } catch {
    return false;
  }
}

/**
 * Deletes something of the cache if it can. What stays is not used by anyone.
 * @param path - Where it is.
 */
function discard(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    // NOTE: a folder in it may not let anything be deleted; it is tried again later.
  }
}

/**
 * Deletes what installs that were interrupted left. One going on is never that old.
 * @param cache - The folder with the installs.
 */
function deleteLeftovers(cache: string): void {
  for (const name of readdirSync(cache).filter((one) => TEMPORARY.test(one))) {
    const path = join(cache, name);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat !== undefined && Date.now() - stat.mtimeMs > LIMITS.timeoutMs) {
      discard(path);
    }
  }
}

/**
 * Whether an install is whole and nobody else could have changed it.
 * @param folder - The install.
 * @param version - The version it should have.
 * @returns True if so.
 */
function isInstalled(folder: string, version: string): boolean {
  try {
    if (!isOwnFolder(folder)) return false;
    const file = join(folder, "node_modules", PACKAGE, "package.json");
    const data: unknown = JSON.parse(readFileSync(file, "utf8"));

    return (
      isObject(data) && data.version === version && existsSync(cliOf(folder))
    );
  } catch {
    return false;
  }
}

/** A program that installs packages. */
interface Installer {
  file: string;
  args: string[];
}

/**
 * What installs a version in the folder it runs in.
 * @param version - An exact version.
 * @param programs - How to find programs.
 * @returns Under bun, that same one. Under node, npm or, without it, bun; null without either.
 */
function installerOf(version: string, programs: Programs): Installer | null {
  const wanted = `${PACKAGE}@${version}`;
  const common = ["--ignore-scripts", `--registry=${REGISTRY}`];
  const { find, runtime } = programs;
  const npm = runtime.isBun ? null : find("npm");
  if (npm !== null) {
    return {
      file: npm,
      args: [
        "install",
        "--prefix=.",
        "--no-audit",
        "--no-fund",
        "--no-package-lock",
        `--${SCOPE}:registry=${REGISTRY}`,
        ...common,
        wanted,
      ],
    };
  }

  const bun = runtime.isBun ? runtime.file : find("bun");

  return bun === null
    ? null
    : { file: bun, args: ["add", "--exact", ...common, wanted] };
}

/**
 * Puts a finished install in its place. Another process may have put its own there first,
 * and that one stays; a broken one is put aside and looked at again before it is deleted.
 * @param temporary - The finished one, in the same folder.
 * @param folder - Its place.
 * @param version - What its package.json has to say.
 * @throws Error if it cannot be put there and there is none.
 */
function putInPlace(temporary: string, folder: string, version: string): void {
  if (isInstalled(folder, version)) return;
  const aside = temporaryIn(dirname(folder), version);
  if (lstatSync(folder, { throwIfNoEntry: false }) !== undefined) {
    // NOTE: as something recent, or another process would delete it as a leftover.
    const now = new Date();
    lutimesSync(folder, now, now);
    renameSync(folder, aside);
  }

  try {
    // NOTE: another process may have finished between looking and putting it aside.
    renameSync(isInstalled(aside, version) ? aside : temporary, folder);
  } catch (error) {
    if (!isInstalled(folder, version)) throw error;
  } finally {
    discard(aside);
  }
}

/**
 * Installs a version in a temporary folder and then gives it its name, so a half install is
 * never used. The installer runs in that folder, whose settings name the registry.
 * @param folder - Where it goes.
 * @param version - An exact version.
 * @param installer - What installs it.
 * @param programs - What to run it with.
 * @returns Whether it is there.
 */
async function install(
  folder: string,
  version: string,
  installer: Installer,
  programs: Programs,
): Promise<boolean> {
  const temporary = temporaryIn(dirname(folder), version);

  try {
    mkdirSync(temporary, { mode: OWN_FOLDER });
    writeFileSync(join(temporary, "package.json"), '{ "private": true }\n');
    writeFileSync(
      join(temporary, ".npmrc"),
      `registry=${REGISTRY}\n${SCOPE}:registry=${REGISTRY}\n`,
    );
    writeFileSync(
      join(temporary, BUN_SETTINGS),
      `[install]\nregistry = "${REGISTRY}"\n\n[install.scopes]\n"${SCOPE}" = "${REGISTRY}"\n`,
    );

    const { env, runtime } = programs;
    const { code } = await run(installer.file, installer.args, {
      cwd: temporary,
      env: {
        ...env,
        // NOTE: npm is a script that looks for `node`, and has to find the one of the panel.
        PATH: [dirname(runtime.file), env.PATH].filter(Boolean).join(delimiter),
      },
      ...LIMITS,
    });

    if (code !== 0 || !isInstalled(temporary, version)) return false;
    putInPlace(temporary, folder, version);

    return true;
  } catch {
    return false;
  } finally {
    discard(temporary);
  }
}

/**
 * Finds the `issue-flow` a repo pins, and installs it the first time. It never throws.
 * @param repo - Its name, for the user.
 * @param path - Its checkout.
 * @param programs - How to find and run programs.
 * @returns How to run it, in any folder; or what is wrong and what to do.
 * @example await issueFlow("acme/widgets", "/home/ana/widgets", programsOf(process.env))
 */
export async function issueFlow(
  repo: string,
  path: string,
  programs: Programs,
): Promise<IssueFlow | FlowProblem> {
  const pinned = await pinnedVersion(repo, path, programs);
  if ("problem" in pinned) return pinned;
  const { version } = pinned;

  const { env, runtime } = programs;
  const cache = cacheFolder(env, "issue-flow");
  if (!isSafeCache(cache)) return { problem: messages.repos.unsafeCache(repo) };
  deleteLeftovers(cache);

  const folder = join(cache, version);
  if (!isInstalled(folder, version)) {
    const failed = { problem: messages.repos.installFailed(repo, version) };
    if (Date.now() - (failures.get(folder) ?? -Infinity) < FAILED_MS) {
      return failed;
    }

    const installer = installerOf(version, programs);
    if (installer === null) {
      return { problem: messages.repos.noProgram(repo, "npm") };
    }

    const going =
      installing.get(folder) ?? install(folder, version, installer, programs);

    installing.set(folder, going);
    const isThere = await going;
    installing.delete(folder);
    failures.delete(folder);
    if (!isThere) {
      failures.set(folder, Date.now());

      return failed;
    }
  }

  const cli = cliOf(folder);

  // NOTE: bun would also load the `bunfig.toml` and the `.env` of the checkout.
  const args = runtime.isBun
    ? [`--config=${join(folder, BUN_SETTINGS)}`, "--env-file=/dev/null", cli]
    : [cli];

  return { file: runtime.file, args, version };
}
