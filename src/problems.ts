/** @file What to look at in each repo, as the board tells it. */
import { withoutHome } from "./home.js";
import { messages } from "./messages.js";
import type { BoardInput, Listed } from "./places.js";

/** Something to look at in a repo. */
export interface BoardProblem {
  repo: string;
  /** The repos whose panel tells it: itself, or those with topics that are worked there. */
  tellIn: string[];
  /** Whether nothing of the repo could be read. */
  unread: boolean;
  text: string;
}

/** The path of the settings, which is only named. It may have spaces. */
const SETTINGS_FILE = /(?<![\w./@-])~?\/[^«»,:\n]*?\/board\.json/gu;

/** A path from the root. An address and a path inside a repo are not one. */
const ABSOLUTE = /(?<![\w./@~-])\/(?!\/)[^\s«»"'`,;)]*[^\s«»"'`,;).:]/gu;

/**
 * Takes the folders of this computer out of a text.
 * @param text - A problem.
 * @param home - The home folder, shown as `~`.
 * @returns It, with nothing of where things are but what is under `~`.
 * @example withoutPaths("No se lee /home/ana/x", "/home/ana") // "No se lee ~/x"
 */
export function withoutPaths(text: string, home: string): string {
  return withoutHome(text, home)
    .replaceAll(SETTINGS_FILE, "board.json")
    .replaceAll(ABSOLUTE, messages.repos.somePath);
}

/**
 * The repos where topics are worked whose worktrees are not known.
 * @param input - What was read.
 * @param topics - All of them.
 * @returns What to do in each one.
 */
function withoutWorktrees(
  input: BoardInput,
  topics: readonly Listed[],
): BoardProblem[] {
  const repos = new Set(topics.map(({ repo }) => repo));
  const { noWorktrees, notInSettings } = messages.repos;

  return [...repos]
    .filter((repo) => input.worktrees[repo] === undefined)
    .map((repo) => ({
      repo,
      tellIn: [
        ...new Set(
          topics
            .filter((one) => one.repo === repo)
            .map(({ data }) => data.repo),
        ),
      ],
      unread: false,
      text: (input.config.repos[repo] === undefined
        ? notInSettings
        : noWorktrees)(repo),
    }));
}

/**
 * What to look at in each repo.
 * @param input - What was read.
 * @param topics - All of them.
 * @returns First the repos that could not be read, also those of the settings.
 * @example problemsOf(input, listTopics(input))
 */
export function problemsOf(
  input: BoardInput,
  topics: readonly Listed[],
): BoardProblem[] {
  const { names } = input.config;
  const settings = Object.entries(input.config.repoProblems).map(
    ([repo, text]) => ({
      repo,
      // NOTE: one whose name is wrong has no page, so the others tell it.
      tellIn: names.includes(repo) ? [repo] : names,
      unread: true,
      text,
    }),
  );

  const unread = input.repos.flatMap((data) =>
    "problem" in data
      ? [
          {
            repo: data.repo,
            tellIn: [data.repo],
            unread: true,
            text: data.problem,
          },
        ]
      : [],
  );

  const read = input.repos.flatMap((data) => {
    if ("problem" in data) return [];
    const { repo, problems, rejected, warnings } = data;
    const { badTopics, rejected: leftOut, warnings: warned } = messages.repos;

    return [
      ...rejected.slice(0, 1).map((at) => leftOut(rejected.length, at)),
      ...(problems > 0 ? [badTopics(problems)] : []),
      ...(warnings > 0 ? [warned(warnings)] : []),
    ].map((text) => ({ repo, tellIn: [repo], unread: false, text }));
  });

  const told = new Set(
    [...settings, ...unread].map(({ repo }) => repo.toLowerCase()),
  );

  // NOTE: a repo that already tells why it fails says it once, but the others need it too.
  const unknown = withoutWorktrees(input, topics)
    .map((one) =>
      told.has(one.repo.toLowerCase())
        ? { ...one, tellIn: one.tellIn.filter((repo) => repo !== one.repo) }
        : one,
    )
    .filter(({ tellIn }) => tellIn.length > 0);

  return [...settings, ...unread, ...unknown, ...read].map((one) => ({
    ...one,
    text: withoutPaths(one.text, input.home),
  }));
}
