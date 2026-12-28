/**
 * @file Reads the topics of each repo with its own `issue-flow`, at the version its
 * `.agents/runner.json` pins. What goes wrong in a repo is told and never stops another.
 */
import { statSync } from "node:fs";
import { join } from "node:path";
import type { RepoConfig } from "./config.js";
import { issueFlow } from "./issue-flow.js";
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

/** The colors and other codes a program writes for a terminal. */
// oxlint-disable-next-line eslint/no-control-regex -- these codes start with a control character
const TERMINAL_CODES = /\u001B\[[0-9;]*[A-Za-z]/gu;

/** What else could change how a text is shown. */
const CONTROLS = /[\p{Cc}\p{Cf}]/gu;

/** The user and password of an address, up to the last `@` before its path. */
const CREDENTIALS = /(?<=:\/\/)[^/?#\s]*@/gu;

/** How `issue-flow` starts what it says itself. What git or node say is not shown. */
const OWN_LINE = "issue-flow:";

/** The longest reason of `issue-flow` that is shown. */
const REASON_LENGTH = 300;

/** A repo cannot be read; the message is for the user. */
class RepoError extends Error {}

/**
 * Why `issue-flow` failed, in its own words.
 * @param stderr - What it wrote.
 * @returns Its lines as one, without passwords; empty if it said nothing itself.
 * @example reasonOf("issue-flow: no hay red\n") // "issue-flow: no hay red"
 */
export function reasonOf(stderr: string): string {
  return stderr
    .replaceAll(TERMINAL_CODES, "")
    .split(/[\r\n]+/u)
    .map((line) => line.replaceAll(CONTROLS, "").trim())
    .filter((line) => line.startsWith(OWN_LINE))
    .join(" ")
    .replaceAll(CREDENTIALS, "")
    .slice(0, REASON_LENGTH);
}

/**
 * The JSON a command wrote.
 * @param repo - The one that was read.
 * @param ran - How the command ended.
 * @returns It, parsed.
 * @throws RepoError if the command did not end well or wrote something else.
 */
function outputOf(repo: string, ran: Ran): unknown {
  if (ran.stopped === "timeout") {
    throw new RepoError(messages.repos.timeout(repo));
  }

  if (ran.stopped === "output") {
    throw new RepoError(messages.repos.tooMuch(repo));
  }

  if (ran.code !== 0) {
    throw new RepoError(messages.repos.failed(repo, reasonOf(ran.stderr)));
  }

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
  const flow = await issueFlow(repo, path, programs);
  if ("problem" in flow) throw new RepoError(flow.problem);

  const ran = await run(flow.file, [...flow.args, "topics", "list", "--json"], {
    cwd: path,
    env: programs.env,
    ...limits,
  });

  const data = checked(repo, outputOf(repo, ran));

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
    const problem =
      error instanceof RepoError
        ? error.message
        : messages.repos.failed(repo, "");

    return { repo, problem };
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
