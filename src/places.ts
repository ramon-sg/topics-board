/**
 * @file What this computer has of each topic: its checkouts, worktree, terminal and session.
 * It is only for the server: the paths here never go in the board. It does not read
 * anything: it gets what was read.
 */
import { repoKey, type Config } from "./config.js";
import { isInside } from "./paths.js";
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
  /** The `ref` of each terminal titled with its id, unless two topics may claim them. */
  workspaces: string[];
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
 * The key of a topic that a repo names.
 * @param repo - The repo that names it.
 * @param reference - Its id or, if another repo lists it, `owner/name:id`.
 * @returns Its key, in lower case: GitHub ignores it in the names of repos.
 * @example lookupKey("acme/widgets", "Acme/API:pay") // "acme/api:pay"
 */
export function lookupKey(repo: string, reference: string): string {
  const key = reference.includes(":") ? reference : keyOf(repo, reference);

  return key.toLowerCase();
}

/**
 * Whether nothing is left to do in a topic.
 * @param topic - Only its state matters.
 * @returns True if it is done or discarded.
 * @example isOver({ ...topic, state: "discarded" }) // true
 */
export function isOver(topic: Pick<Topic, "state">): boolean {
  return topic.state === "done" || topic.state === "discarded";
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

/** The usual names of the branches that stay. */
const LASTING =
  /^(?:main|master|trunk|dev|develop|development|staging|stage|production|prod|(?:release|releases)(?:\/.*)?)$/iu;

/**
 * Whether the worktree of a finished topic is there for more than it: a PR may also be of a
 * branch that stays, as the one that takes `develop` to `main`.
 * @param worktree - It, on the branch of one of the topic's PRs.
 * @param listed - The topic.
 * @param topics - All of them.
 * @param checkout - The repo where it is worked.
 * @returns True if its branch is the default one, has the name of one that stays, was the one
 *   of another topic too, or has commits from after the merge that are on GitHub. With some
 *   that are not, it is still told, so nobody loses sight of them.
 */
function isLasting(
  worktree: Worktree,
  listed: Listed,
  topics: Listed[],
  checkout: Checkout | undefined,
): boolean {
  const { branch, pushedAt } = worktree;
  if (branch === null) return false;
  if (branch === checkout?.defaultBranch || LASTING.test(branch)) return true;

  /**
   * The PRs of a topic on that branch.
   * @param topic - It.
   * @returns Them.
   */
  const prsOn = (topic: Topic): Topic["prs"] =>
    topic.prs.filter((pr) => pr.branch === branch);

  const isShared = topics.some(
    ({ key, repo, topic }) =>
      key !== listed.key && repo === listed.repo && prsOn(topic).length > 0,
  );

  const merges = prsOn(listed.topic).map(({ mergedAt }) =>
    Date.parse(mergedAt ?? ""),
  );

  return (
    isShared ||
    (typeof pushedAt === "number" &&
      merges.length > 0 &&
      merges.every((at) => pushedAt > at))
  );
}

/**
 * Whether a topic has an open PR on a branch.
 * @param topic - Its PRs are looked at.
 * @param branch - Its name; null is on none.
 * @returns True if so.
 */
function isOpenOn(topic: Topic, branch: string | null): boolean {
  return (
    branch !== null &&
    topic.prs.some((pr) => pr.state === "OPEN" && pr.branch === branch)
  );
}

/**
 * The topics a session may work on: those whose open PR is on the branch of its worktree
 * or, without any, those it is named after, if it runs in a checkout of their repos. Of
 * these, one being worked on goes before one that is not, and a finished one goes last.
 * @param session - One that is alive.
 * @param topics - All of them.
 * @param input - What was read.
 * @returns Those that tie; it is only of a topic if there is one.
 */
function topicsOfSession(
  session: Session,
  topics: Listed[],
  input: BoardInput,
): Listed[] {
  const { cwd, name } = session;
  // NOTE: a worktree may be inside another one: the innermost is where it runs.
  const [inner] = Object.entries(input.worktrees)
    .flatMap(([repo, { worktrees }]) =>
      worktrees.map(({ path, branch }) => ({ repo, path, branch })),
    )
    .filter(({ path }) => isInside(path, cwd))
    .reduce<Array<{ repo: string; path: string; branch: string | null }>>(
      ([best], one) => [
        best !== undefined && best.path.length >= one.path.length ? best : one,
      ],
      [],
    );

  const byBranch = topics.filter(
    ({ repo, topic }) => repo === inner?.repo && isOpenOn(topic, inner.branch),
  );

  if (byBranch.length > 0) return byBranch;

  const named = topics.filter(
    ({ topic, repo, data }) =>
      topic.id === name &&
      (isInRepo(input.worktrees[repo], cwd) ||
        isInRepo(input.worktrees[data.repo], cwd)),
  );

  return (
    CLAIMS.map((states) =>
      named.filter(({ topic }) => states.includes(topic.state)),
    ).find((tied) => tied.length > 0) ?? []
  );
}

/**
 * The terminals of a topic: titled with its id and open in a checkout of the repo where it is
 * worked or of the one that lists it, which is where the panel opens it.
 * @param listed - The topic.
 * @param topics - All of them: two may have the same id in different main repos.
 * @param input - What was read.
 * @returns The `ref` of each one; none if another topic may claim them.
 */
function workspacesOf(
  listed: Listed,
  topics: Listed[],
  input: BoardInput,
): string[] {
  const { key, topic, repo, data } = listed;
  const repos = [repo, data.repo];
  const isClaimed = topics.some(
    (other) =>
      other.key !== key &&
      other.topic.id === topic.id &&
      (repos.includes(other.repo) || repos.includes(other.data.repo)),
  );

  if (isClaimed) return [];

  return input.workspaces
    .filter(
      ({ title, cwd }) =>
        title === topic.id &&
        repos.some((one) => isInRepo(input.worktrees[one], cwd)),
    )
    .map(({ ref }) => ref);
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

  const users = input.sessions.map((session) => ({
    session,
    tied: topicsOfSession(session, topics, input),
  }));

  /**
   * The worktree of a topic, unless it is over and the worktree is not only of it.
   * @param listed - The topic.
   * @returns It, or null.
   */
  const freeWorktreeOf = (listed: Listed): Worktree | null => {
    const { key, topic, repo } = listed;
    const worktree = worktreeOf(topic, worktrees[repo]);
    if (worktree === null || !isOver(topic)) return worktree;
    if (isLasting(worktree, listed, topics, worktrees[repo])) return null;

    const isTaken =
      topics.some(
        (other) =>
          other.key !== key &&
          other.repo === repo &&
          isOpenOn(other.topic, worktree.branch),
      ) ||
      users.some(
        ({ session, tied }) =>
          isInside(worktree.path, session.cwd) &&
          tied.some((other) => other.key !== key),
      );

    return isTaken ? null : worktree;
  };

  const places = new Map<string, Place>(
    topics.map((listed) => [
      listed.key,
      {
        id: listed.topic.id,
        mainRepo: listed.data.repo,
        mainCheckout: checkoutOf(listed.data.repo),
        repo: listed.repo,
        checkout: checkoutOf(listed.repo),
        worktree: freeWorktreeOf(listed),
        workspaces: workspacesOf(listed, topics, input),
        session: null,
      },
    ]),
  );

  for (const { session, tied } of users) {
    const [only] = tied;
    const place =
      only === undefined || tied.length > 1 ? undefined : places.get(only.key);

    if (
      place !== undefined &&
      (place.session === null || place.session.startedAt < session.startedAt)
    ) {
      place.session = session;
    }
  }

  return places;
}
