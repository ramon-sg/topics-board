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
}

/** A repo on this computer. Its paths are real ones, without symlinks. */
export interface Checkout {
  /** The main checkout. */
  path: string;
  worktrees: Worktree[];
}

const LIMITS = { timeoutMs: 10_000, maxBytes: 4_000_000 };

const BRANCH = "refs/heads/";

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

  return code === 0 ? parse(stdout) : null;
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
