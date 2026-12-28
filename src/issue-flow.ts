/**
 * @file The `issue-flow` of each repo, at the version its `.agents/runner.json` pins. It is
 * installed once in a folder of the panel and run from there: `npx` and `bun x` in a checkout
 * would let its `.npmrc` or `bunfig.toml` decide which code runs.
 */
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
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

/** Only the user's. */
const OWN_FOLDER = 0o700;

/** The settings of bun beside each install: they replace those of any project. */
const BUN_SETTINGS = "bunfig.toml";

/** The installs going on in this process, by their folder. */
const installing = new Map<string, Promise<boolean>>();

/**
 * Whether a version comes before the first one that works. What follows a hyphen is ignored.
 * @param version - An exact version.
 * @returns True if so.
 */
function isTooOld(version: string): boolean {
  const [mine, oldest] = [version, OLDEST].map((one) =>
    (one.split("-")[0] ?? "").split(".").map(Number),
  );

  const index = (mine ?? []).findIndex((part, at) => part !== oldest?.[at]);

  return index !== -1 && (mine?.[index] ?? 0) < (oldest?.[index] ?? 0);
}

/**
 * The version a repo pins.
 * @param repo - Its name, for the user.
 * @param path - Its checkout.
 * @returns The version, or what is wrong. Its `runner` does not matter here.
 */
function pinnedVersion(
  repo: string,
  path: string,
): { version: string } | FlowProblem {
  const file = join(path, ".agents", "runner.json");
  if (!existsSync(file)) return { problem: messages.repos.noRunner(repo) };

  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { problem: messages.repos.badRunner(repo) };
  }

  const tools = isObject(data) ? data.tools : undefined;
  const version = isObject(tools) ? tools[PACKAGE] : undefined;
  if (typeof version !== "string" || !EXACT.test(version)) {
    return { problem: messages.repos.badRunner(repo) };
  }

  return isTooOld(version)
    ? { problem: messages.repos.oldFlow(repo, version, OLDEST) }
    : { version };
}

/**
 * The folder with one install per version.
 * @param env - Its `XDG_CACHE_HOME`, if it is absolute, and `HOME` are used.
 * @returns Its path.
 */
function cacheFolder(env: NodeJS.ProcessEnv): string {
  const xdg = env.XDG_CACHE_HOME;
  const cache =
    xdg !== undefined && isAbsolute(xdg) ? xdg : join(homeOf(env), ".cache");

  return join(cache, "topics-board", "issue-flow");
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
 * Whether an install is whole.
 * @param folder - The install.
 * @param version - The version it should have.
 * @returns True if so.
 */
function isInstalled(folder: string, version: string): boolean {
  try {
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
 * @returns npm or, without it, bun; null without either.
 */
function installerOf(version: string, programs: Programs): Installer | null {
  const wanted = `${PACKAGE}@${version}`;
  const common = ["--ignore-scripts", `--registry=${REGISTRY}`];
  const npm = programs.find("npm");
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

  const bun = programs.find("bun");

  return bun === null
    ? null
    : { file: bun, args: ["add", "--exact", ...common, wanted] };
}

/**
 * Puts a finished install in its place. Another process may have put its own there first,
 * and that one stays; a broken one is replaced.
 * @param temporary - The finished one, in the same folder.
 * @param folder - Its place.
 * @param version - What its package.json has to say.
 * @throws Error if it cannot be put there and there is none.
 */
function putInPlace(temporary: string, folder: string, version: string): void {
  if (isInstalled(folder, version)) return;
  rmSync(folder, { recursive: true, force: true });
  try {
    renameSync(temporary, folder);
  } catch (error) {
    if (!isInstalled(folder, version)) throw error;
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
  const cache = dirname(folder);
  const temporary = join(cache, `.${version}-${randomUUID()}`);

  try {
    mkdirSync(temporary, { recursive: true, mode: OWN_FOLDER });
    chmodSync(cache, OWN_FOLDER);
    writeFileSync(join(temporary, "package.json"), '{ "private": true }\n');
    writeFileSync(
      join(temporary, ".npmrc"),
      `registry=${REGISTRY}\n${SCOPE}:registry=${REGISTRY}\n`,
    );
    writeFileSync(
      join(temporary, BUN_SETTINGS),
      `[install]\nregistry = "${REGISTRY}"\n\n[install.scopes]\n"${SCOPE}" = "${REGISTRY}"\n`,
    );

    const { env } = programs;
    // NOTE: npm is a script that looks for `node`.
    const folders = [installer.file, programs.find("node")].flatMap((file) =>
      file === null ? [] : [dirname(file)],
    );

    const { code } = await run(installer.file, installer.args, {
      cwd: temporary,
      env: {
        ...env,
        PATH: [env.PATH, ...folders].filter(Boolean).join(delimiter),
      },
      ...LIMITS,
    });

    if (code !== 0 || !isInstalled(temporary, version)) return false;
    putInPlace(temporary, folder, version);

    return true;
  } catch {
    return false;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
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
  const pinned = pinnedVersion(repo, path);
  if ("problem" in pinned) return pinned;
  const { version } = pinned;

  const node = programs.find("node");
  const file = node ?? programs.find("bun");
  if (file === null) {
    return { problem: messages.repos.noProgram(repo, "node") };
  }

  const folder = join(cacheFolder(programs.env), version);
  if (!isInstalled(folder, version)) {
    const installer = installerOf(version, programs);
    if (installer === null) {
      return { problem: messages.repos.noProgram(repo, "npm") };
    }

    const going =
      installing.get(folder) ?? install(folder, version, installer, programs);

    installing.set(folder, going);
    const isThere = await going;
    installing.delete(folder);
    if (!isThere) {
      return { problem: messages.repos.installFailed(repo, version) };
    }
  }

  const cli = cliOf(folder);

  // NOTE: bun would also load the `bunfig.toml` and the `.env` of the checkout.
  return node === null
    ? {
        file,
        args: [
          `--config=${join(folder, BUN_SETTINGS)}`,
          "--env-file=/dev/null",
          cli,
        ],
      }
    : { file, args: [cli] };
}
