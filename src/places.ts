/**
 * @file What this computer has of each topic: its checkouts, worktree, terminal and session.
 * It is only for the server: the paths here never go in the board. It does not read
 * anything: it gets what was read.
 */
import { sep } from "node:path";
import { repoKey, type Config } from "./config.js";
import type { RepoData, RepoProblem } from "./repos.js";
import type { Session } from "./sessions.js";
import type { Topic } from "./topics-data.js";
import type { Checkout, Worktree } from "./worktrees.js";

/** An open terminal of cmux. */
export interface Workspace {
  ref: string;
  title: string;
  /** By its real path. */
  cwd: string;
}

/** Everything the board is made of. */
export interface BoardInput {
  repos: ReadonlyArray<RepoData | RepoProblem>;
  sessions: readonly Session[];
  /** By the name of each repo in `board.json`. */
  worktrees: Readonly<Record<string, Checkout>>;
  workspaces: readonly Workspace[];
  /** The keys of the topics being started. */
  starting: ReadonlySet<string>;
  config: Config;
  now: Date;
  /** The home folder, as `homeOf` gives it: the board shows it as `~`. */
  home: string;
}

/** Where a topic is on this computer. */
export interface Place {
  id: string;
  mainRepo: string;
  /** The main checkout of the repo that lists it, if it is known. */
  mainCheckout: string | null;
  /** Where the work happens. */
  repo: string;
  /** The main checkout of that repo, if it is known. */
  checkout: string | null;
  /** The one on the branch of its open PR or, without one, of its merged PR. */
  worktree: Worktree | null;
  /** The `ref` of the terminal titled with its id, unless two topics may claim it. */
  workspace: string | null;
  session: Session | null;
}

/** A topic with its key and its repos. */
export interface Listed {
  key: string;
  data: RepoData;
  topic: Topic;
  /** Where the work happens, named as in `board.json` if it is there. */
  repo: string;
}

/** The order in which topics with the same id claim a session. */
const CLAIMS: ReadonlyArray<ReadonlyArray<Topic["state"]>> = [
  ["in-progress", "with-issue"],
  ["free", "blocked", "unread"],
  ["done", "discarded"],
];

/**
 * The key of something a repo lists: a topic, a group or a concession.
 * @param repo - The repo that lists it.
 * @param id - Its id there, whatever it has: it never takes the key of another repo.
 * @returns It.
 * @example keyOf("acme/widgets", "list") // "acme/widgets:list"
 */
export function keyOf(repo: string, id: string): string {
  return `${repo}:${id}`;
}

/**
 * The topics of every repo that was read.
 * @param input - What was read.
 * @returns Them, in the order of the repos.
 * @example listTopics(input).map(({ key }) => key) // ["acme/widgets:list"]
 */
export function listTopics(
  input: Pick<BoardInput, "repos" | "config">,
): Listed[] {
  const known = input.config.repos;

  return input.repos.flatMap((data) =>
    "problem" in data
      ? []
      : data.topics.map((topic) => ({
          key: keyOf(data.repo, topic.id),
          data,
          topic,
          repo: repoKey(known, topic.repo) ?? topic.repo,
        })),
  );
}

/**
 * Whether a path is a folder or something in it.
 * @param folder - The one that may hold it.
 * @param path - What is looked for.
 * @returns True if so.
 */
function isInside(folder: string, path: string): boolean {
  return path === folder || path.startsWith(`${folder}${sep}`);
}

/**
 * Whether a path is in a checkout of a repo: the main one or any worktree.
 * @param checkout - The repo; undefined if it is not known.
 * @param path - What is looked for.
 * @returns True if so.
 */
function isInRepo(checkout: Checkout | undefined, path: string): boolean {
  return (
    checkout !== undefined &&
    [checkout, ...checkout.worktrees].some((one) => isInside(one.path, path))
  );
}

/**
 * The worktree of a topic. The main checkout is never one, whatever its branch.
 * @param topic - Its open PRs are looked at first.
 * @param checkout - The repo where it is worked.
 * @returns It, or null.
 */
function worktreeOf(
  topic: Topic,
  checkout: Checkout | undefined,
): Worktree | null {
  const branches = (["OPEN", "MERGED"] as const).flatMap((state) =>
    topic.prs.flatMap((pr) =>
      pr.state === state && pr.branch !== null ? [pr.branch] : [],
    ),
  );

  for (const branch of branches) {
    const found = checkout?.worktrees.find((one) => one.branch === branch);
    if (found !== undefined) return found;
  }

  return null;
}

/**
 * The topic a session works on: the one whose open PR is on the branch of its worktree or,
 * without one, the one it is named after, if it runs in a checkout of its repos.
 * @param session - One that is alive.
 * @param topics - All of them.
 * @param places - The places found so far, by key.
 * @param input - What was read.
 * @returns The key of the topic, or undefined.
 */
function topicOfSession(
  session: Session,
  topics: Listed[],
  places: ReadonlyMap<string, Place>,
  input: BoardInput,
): string | undefined {
  const { cwd, name } = session;
  // NOTE: a worktree may be inside another one: the innermost is where it runs.
  const [folder] = Object.values(input.worktrees)
    .flatMap(({ worktrees }) => worktrees.map(({ path }) => path))
    .filter((path) => isInside(path, cwd))
    .reduce<string[]>(
      ([best = ""], path) => [path.length > best.length ? path : best],
      [],
    );

  const byBranch = topics.find(
    ({ key, topic }) =>
      folder !== undefined &&
      places.get(key)?.worktree?.path === folder &&
      topic.prs.some(
        ({ state, branch }) =>
          state === "OPEN" && branch === places.get(key)?.worktree?.branch,
      ),
  );

  if (byBranch !== undefined) return byBranch.key;

  const named = topics.filter(
    ({ topic, repo, data }) =>
      topic.id === name &&
      (isInRepo(input.worktrees[repo], cwd) ||
        isInRepo(input.worktrees[data.repo], cwd)),
  );

  return CLAIMS.flatMap((states) =>
    named.filter(({ topic }) => states.includes(topic.state)),
  )[0]?.key;
}

/**
 * The terminal of a topic: titled with its id and open in a checkout of its repo.
 * @param listed - The topic.
 * @param topics - All of them: two may have the same id in different main repos.
 * @param input - What was read.
 * @returns Its `ref`; null without one, or if another topic may claim it.
 */
function workspaceOf(
  listed: Listed,
  topics: Listed[],
  input: BoardInput,
): string | null {
  const { topic, repo } = listed;
  const claims = topics.filter(
    (other) => other.topic.id === topic.id && other.repo === repo,
  );

  if (claims.length > 1) return null;

  return (
    input.workspaces.find(
      ({ title, cwd }) =>
        title === topic.id && isInRepo(input.worktrees[repo], cwd),
    )?.ref ?? null
  );
}

/**
 * Finds what this computer has of each topic. A session serves one topic, and the newest of
 * a topic wins.
 * @param input - What was read.
 * @returns The place of each topic, by its key.
 * @example findPlaces(input).get("acme/widgets:list")?.worktree
 */
export function findPlaces(input: BoardInput): Map<string, Place> {
  const { worktrees, config } = input;
  const topics = listTopics(input);

  /**
   * The main checkout of a repo.
   * @param repo - Its name.
   * @returns As git gives it or, if git could not, as `board.json` does.
   */
  const checkoutOf = (repo: string): string | null =>
    worktrees[repo]?.path ?? config.repos[repo]?.path ?? null;

  const places = new Map<string, Place>(
    topics.map((listed) => [
      listed.key,
      {
        id: listed.topic.id,
        mainRepo: listed.data.repo,
        mainCheckout: checkoutOf(listed.data.repo),
        repo: listed.repo,
        checkout: checkoutOf(listed.repo),
        worktree: worktreeOf(listed.topic, worktrees[listed.repo]),
        workspace: workspaceOf(listed, topics, input),
        session: null,
      },
    ]),
  );

  for (const session of input.sessions) {
    const key = topicOfSession(session, topics, places, input);
    const place = key === undefined ? undefined : places.get(key);
    if (
      place !== undefined &&
      (place.session === null || place.session.startedAt < session.startedAt)
    ) {
      place.session = session;
    }
  }

  return places;
}
