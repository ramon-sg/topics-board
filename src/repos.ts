/**
 * @file Reads the topics of each repo with its own `issue-flow`, at the version its
 * `.agents/runner.json` pins. What goes wrong in a repo is told and never stops another.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import type { RepoConfig } from "./config.js";
import { isObject, ShapeError } from "./json.js";
import { messages } from "./messages.js";
import type { Programs } from "./programs.js";
import { run, type Ran } from "./run.js";
import { DATA_VERSIONS, topicsData, type TopicsData } from "./topics-data.js";

/** The topics of a repo; `repo` is its name in `board.json`. */
export type RepoData = TopicsData;

/** A repo that could not be read. */
export interface RepoProblem {
  repo: string;
  /** What happens and what to do, for the user. */
  problem: string;
}

/** How long and how much `issue-flow` may take. */
export interface Limits {
  timeoutMs: number;
  maxBytes: number;
}

const LIMITS: Limits = { timeoutMs: 60_000, maxBytes: 32_000_000 };

const PACKAGE = "@ramon-sg/issue-flow";

/** The first version whose topics the panel can read. */
const OLDEST = "0.10.0";

/** An exact version, and nothing else: it goes in a command. */
const EXACT =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;

/** The program of each runner, and its arguments before the package. */
const RUNNERS = {
  bun: { program: "bun", args: ["x", "--bun"] },
  node: { program: "npx", args: ["--yes"] },
} as const;

/** The colors and other codes a program writes for a terminal. */
// oxlint-disable-next-line eslint/no-control-regex -- these codes start with a control character
const TERMINAL_CODES = /\u001B\[[0-9;]*[A-Za-z]/gu;

/** The user and password of an address. */
const CREDENTIALS = /\/\/[^/@\s]+@/gu;

/** The longest reason of `issue-flow` that is shown. */
const REASON_LENGTH = 300;

/** A repo cannot be read; the message is for the user. */
class RepoError extends Error {}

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
 * The command that lists the topics of a repo, from its `runner.json`.
 * @param repo - Its name.
 * @param path - Its checkout.
 * @returns The program and its arguments.
 * @throws RepoError if the file is missing or cannot be used, or the version is too old.
 */
function commandOf(
  repo: string,
  path: string,
): { program: string; args: string[] } {
  const file = join(path, ".agents", "runner.json");
  if (!existsSync(file)) throw new RepoError(messages.repos.noRunner(repo));

  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new RepoError(messages.repos.badRunner(repo));
  }

  const { runner, tools } = isObject(data) ? data : {};
  const version = isObject(tools) ? tools[PACKAGE] : undefined;
  if (
    (runner !== "bun" && runner !== "node") ||
    typeof version !== "string" ||
    !EXACT.test(version)
  ) {
    throw new RepoError(messages.repos.badRunner(repo));
  }

  if (isTooOld(version)) {
    throw new RepoError(messages.repos.oldFlow(repo, version, OLDEST));
  }

  const { program, args } = RUNNERS[runner];

  return {
    program,
    args: [...args, `${PACKAGE}@${version}`, "topics", "list", "--json"],
  };
}

/**
 * Why `issue-flow` failed, in one line without folders of this computer nor passwords.
 * @param stderr - What it wrote.
 * @param path - The checkout, shown as `.`.
 * @param home - The home folder, shown as `~`.
 * @returns Its own message or, without one, the last line.
 */
function reasonOf(
  stderr: string,
  path: string,
  home: string | undefined,
): string {
  const lines = stderr
    .replaceAll(TERMINAL_CODES, "")
    .split(/[\r\n]+/u)
    .map((line) => line.trim())
    .filter(Boolean);

  const own = lines.find((line) => line.startsWith("issue-flow:"));
  const line = (own ?? lines.at(-1) ?? "")
    .replaceAll(CREDENTIALS, "//")
    .replaceAll(path, ".");

  return (home ? line.replaceAll(home, "~") : line).slice(0, REASON_LENGTH);
}

/**
 * The JSON a command wrote.
 * @param repo - The one that was read.
 * @param ran - How the command ended.
 * @param reason - Why it failed, if it did.
 * @returns It, parsed.
 * @throws RepoError if the command did not end well or wrote something else.
 */
function outputOf(repo: string, ran: Ran, reason: string): unknown {
  if (ran.stopped === "timeout") {
    throw new RepoError(messages.repos.timeout(repo));
  }

  if (ran.stopped === "output") {
    throw new RepoError(messages.repos.tooMuch(repo));
  }

  if (ran.code !== 0) throw new RepoError(messages.repos.failed(repo, reason));

  try {
    return JSON.parse(ran.stdout);
  } catch {
    throw new RepoError(messages.repos.notJson(repo));
  }
}

/**
 * Checks what `issue-flow` gave.
 * @param repo - The repo that was read.
 * @param data - The JSON, parsed.
 * @returns The topics, with the repo named as in `board.json`.
 * @throws RepoError if its version is not known, it is of another repo or its shape is wrong.
 */
function checked(repo: string, data: unknown): RepoData {
  const written = isObject(data) ? data.dataVersion : undefined;
  const version = DATA_VERSIONS.find((known) => known === written);
  if (!isObject(data) || version === undefined) {
    const newer = typeof written === "number" && written > DATA_VERSIONS[1];
    const { newerData, olderData } = messages.repos;
    throw new RepoError(newer ? newerData(repo) : olderData(repo));
  }

  let read: TopicsData;
  try {
    read = topicsData(data, version);
  } catch (error) {
    if (!(error instanceof ShapeError)) throw error;
    throw new RepoError(messages.repos.badShape(repo, error.message));
  }

  if (read.repo.toLowerCase() !== repo.toLowerCase()) {
    throw new RepoError(messages.repos.otherRepo(repo, read.repo));
  }

  return { ...read, repo };
}

/**
 * Tells a folder from a file or nothing.
 * @param path - Where one should be.
 * @returns False if there is no such folder.
 */
function isFolder(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/**
 * Reads the topics of a repo or fails.
 * @param repo - Its name.
 * @param path - Its checkout.
 * @param programs - How to find and run programs.
 * @param limits - How long and how much it may take.
 * @returns Those of its base branch.
 * @throws RepoError saying what to do.
 */
async function topicsOf(
  repo: string,
  path: string,
  programs: Programs,
  limits: Limits,
): Promise<RepoData> {
  if (!isFolder(path)) throw new RepoError(messages.repos.noFolder(repo));
  const { program, args } = commandOf(repo, path);
  const file = programs.find(program);
  if (file === null) {
    throw new RepoError(messages.repos.noProgram(repo, program));
  }

  const { env } = programs;
  const ran = await run(file, args, {
    cwd: path,
    // NOTE: `npx` is a script that looks for `node`, which is beside it.
    env: {
      ...env,
      PATH: [env.PATH, dirname(file)].filter(Boolean).join(delimiter),
    },
    ...limits,
  });

  const data = checked(
    repo,
    outputOf(repo, ran, reasonOf(ran.stderr, path, env.HOME)),
  );

  // NOTE: the topics come from origin, so an old checkout may still lack the folder.
  const empty = data.topics.length === 0 && data.groups.length === 0;
  if (empty && !isFolder(join(path, "docs", "topics"))) {
    throw new RepoError(messages.repos.noTopics(repo));
  }

  return data;
}

/**
 * Reads the topics of a repo with its own `issue-flow`. It never throws.
 * @param repo - Its name, as in `board.json`.
 * @param path - Its checkout.
 * @param programs - How to find and run programs.
 * @param limits - How long and how much it may take.
 * @returns The topics, or what is wrong and what to do.
 * @example await readRepo("acme/widgets", "/home/ana/widgets", programsOf(process.env))
 */
export async function readRepo(
  repo: string,
  path: string,
  programs: Programs,
  limits: Limits = LIMITS,
): Promise<RepoData | RepoProblem> {
  try {
    return await topicsOf(repo, path, programs, limits);
  } catch (error) {
    if (error instanceof RepoError) return { repo, problem: error.message };
    const reason = error instanceof Error ? error.message : String(error);

    return {
      repo,
      problem: messages.repos.failed(
        repo,
        reasonOf(reason, path, programs.env.HOME),
      ),
    };
  }
}

/**
 * Reads every repo at once.
 * @param repos - Those of `board.json`.
 * @param programs - How to find and run programs.
 * @returns What each one gave, in the same order.
 * @example await readRepos(readConfig(process.env).repos, programsOf(process.env))
 */
export async function readRepos(
  repos: Record<string, RepoConfig>,
  programs: Programs,
): Promise<Array<RepoData | RepoProblem>> {
  return Promise.all(
    Object.entries(repos).map(async ([repo, { path }]) =>
      readRepo(repo, path, programs),
    ),
  );
}
