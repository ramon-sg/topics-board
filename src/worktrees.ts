/** @file The worktrees of each repo on this computer, as git tells them. */
import type { RepoConfig } from "./config.js";
import type { Programs } from "./programs.js";
import { run } from "./run.js";

/** A worktree that is not the main checkout. */
export interface Worktree {
  path: string;
  /** Null if it is on no branch. */
  branch: string | null;
  /** Why it is locked, empty if it does not say; null if it is not locked. */
  lock: string | null;
  /** When its last commit was made, if its branch is on GitHub as it is here; if not, null. */
  pushedAt?: number | null;
}

/** A repo on this computer. Its paths are real ones, without symlinks. */
export interface Checkout {
  /** The main checkout. */
  path: string;
  /** The one GitHub has as such, as far as git knows; null if it does not. */
  defaultBranch?: string | null;
  worktrees: Worktree[];
}

/** What git says of the branches. */
type Branches = Required<Pick<Checkout, "defaultBranch">> & {
  /** By the name of each branch. */
  pushedAt: ReadonlyMap<string, number>;
};

const LIMITS = { timeoutMs: 10_000, maxBytes: 4_000_000 };

const BRANCH = "refs/heads/";
const REMOTE = "refs/remotes/origin/";
const REMOTE_HEAD = `${REMOTE}HEAD`;

/** What to say of each branch: where it leads, its commit and when that was made. */
const FORMAT = "%(refname)%09%(symref)%09%(objectname)%09%(committerdate:unix)";

const SECOND_MS = 1000;

/**
 * Reads what git wrote.
 * @param output - Of `git worktree list --porcelain`: a paragraph for each, the main first.
 * @returns The checkout, without the worktrees whose folder is gone; null if it is empty.
 */
function parse(output: string): Checkout | null {
  const [main, ...others] = output
    .split("\n\n")
    .filter((paragraph) => paragraph.trim() !== "")
    .map(
      (paragraph) =>
        new Map(
          paragraph.split("\n").map((line) => {
            const [key = ""] = line.split(" ", 1);

            return [key, line.slice(key.length + 1)];
          }),
        ),
    );

  const path = main?.get("worktree");
  if (!path) return null;

  return {
    path,
    worktrees: others
      .filter((fields) => !fields.has("prunable"))
      .map((fields) => ({
        path: fields.get("worktree") ?? "",
        branch: fields.get("branch")?.replace(BRANCH, "") ?? null,
        lock: fields.get("locked") ?? null,
      })),
  };
}

/**
 * Reads what git knows of the branches of some worktrees. It asks nobody else.
 * @param git - The program.
 * @param checkout - The repo.
 * @param programs - How to run it.
 * @returns It; nothing is known if git cannot tell.
 */
async function branchesOf(
  git: string,
  checkout: Checkout,
  programs: Programs,
): Promise<Branches> {
  const names = checkout.worktrees.flatMap(({ branch }) =>
    branch === null ? [] : [`${BRANCH}${branch}`, `${REMOTE}${branch}`],
  );

  if (names.length === 0) return { defaultBranch: null, pushedAt: new Map() };
  const { stdout } = await run(
    git,
    ["for-each-ref", `--format=${FORMAT}`, REMOTE_HEAD, ...names],
    { cwd: checkout.path, env: programs.env, ...LIMITS },
  );

  const refs = new Map(
    stdout.split("\n").map((line) => {
      const [name = "", leadsTo = "", commit = "", at] = line.split("\t");

      return [name, { leadsTo, commit, at: Number(at) * SECOND_MS }];
    }),
  );

  const head = refs.get(REMOTE_HEAD)?.leadsTo ?? "";

  return {
    defaultBranch: head.startsWith(REMOTE) ? head.slice(REMOTE.length) : null,
    pushedAt: new Map(
      [...refs].flatMap(([ref, { commit, at }]) => {
        if (!ref.startsWith(BRANCH)) return [];
        const name = ref.slice(BRANCH.length);
        const isPushed = refs.get(`${REMOTE}${name}`)?.commit === commit;

        return isPushed ? [[name, at] as const] : [];
      }),
    ),
  };
}

/**
 * Reads the main checkout and the worktrees of a repo.
 * @param path - Any of its checkouts.
 * @param programs - How to find and run programs.
 * @returns Them; null if git cannot tell.
 * @example (await readCheckout("/home/ana/widgets", programs))?.worktrees
 */
export async function readCheckout(
  path: string,
  programs: Programs,
): Promise<Checkout | null> {
  const git = programs.find("git");
  if (git === null) return null;

  const { code, stdout } = await run(git, ["worktree", "list", "--porcelain"], {
    cwd: path,
    env: programs.env,
    ...LIMITS,
  });

  const checkout = code === 0 ? parse(stdout) : null;
  if (checkout === null) return null;
  const { defaultBranch, pushedAt } = await branchesOf(git, checkout, programs);

  return {
    ...checkout,
    defaultBranch,
    worktrees: checkout.worktrees.map((one) => ({
      ...one,
      pushedAt: pushedAt.get(one.branch ?? "") ?? null,
    })),
  };
}

/**
 * Reads the worktrees of every repo at once.
 * @param repos - Those of `board.json`.
 * @param programs - How to find and run programs.
 * @returns Each one by its name in `board.json`, without those git cannot tell.
 * @example await readCheckouts(readConfig(process.env).repos, programs)
 */
export async function readCheckouts(
  repos: Record<string, RepoConfig>,
  programs: Programs,
): Promise<Record<string, Checkout>> {
  const read = await Promise.all(
    Object.entries(repos).map(
      async ([repo, { path }]) =>
        [repo, await readCheckout(path, programs)] as const,
    ),
  );

  return Object.fromEntries(
    read.flatMap(([repo, checkout]) =>
      checkout === null ? [] : [[repo, checkout] as const],
    ),
  );
}
