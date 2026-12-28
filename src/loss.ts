/**
 * @file What would be lost with a worktree. If git cannot tell, it counts as lost.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isObject } from "./json.js";
import { isInside } from "./paths.js";
import type { Programs } from "./programs.js";
import { run } from "./run.js";
import type { Checkout, Worktree } from "./worktrees.js";

/** Where the merged PRs of a topic are. */
export interface MergedPrs {
  /** As `owner/name`. */
  repo: string;
  numbers: readonly number[];
}

const LIMITS = { timeoutMs: 30_000, maxBytes: 128_000_000 };

/** What git leaves in the folder of a worktree with something half done. */
const HALF_DONE = [
  "rebase-merge",
  "rebase-apply",
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "BISECT_LOG",
];

/** Where git keeps the branch it left to go back to. */
const LEFT_BRANCH = [
  join("rebase-merge", "head-name"),
  join("rebase-apply", "head-name"),
  "BISECT_START",
];

/** How git marks a submodule in its index. */
const SUBMODULE = "160000";

/** The mark of a file in its place, whose changes git looks for. */
const TRACKED = "H";

const COMMIT = /^[0-9a-f]{40,64}$/u;

/**
 * Runs git in a worktree.
 * @param programs - How to find it.
 * @param cwd - The worktree.
 * @param args - Its arguments.
 * @returns What it wrote; null if it failed.
 */
async function git(
  programs: Programs,
  cwd: string,
  args: readonly string[],
): Promise<string | null> {
  const file = programs.find("git");
  if (file === null) return null;
  const { code, stdout } = await run(file, args, {
    cwd,
    env: { ...programs.env, GIT_OPTIONAL_LOCKS: "0" },
    ...LIMITS,
  });

  return code === 0 ? stdout.trimEnd() : null;
}

/**
 * Whether what git tracks has something `git status` does not tell: a submodule, which also
 * keeps git from deleting the worktree, or a file whose changes it was told to ignore.
 * @param folder - The worktree.
 * @param index - What `git ls-files -v -s -z` wrote.
 * @returns True if so.
 */
function hasHidden(folder: string, index: string): boolean {
  return index
    .split("\0")
    .filter(Boolean)
    .some((entry) => {
      const [mark, mode] = entry.split(" ", 2);
      if (mode === SUBMODULE) return true;

      // NOTE: a sparse checkout also marks the files that it leaves out.
      return (
        mark !== TRACKED &&
        (mark !== "S" ||
          existsSync(join(folder, entry.slice(entry.indexOf("\t") + 1))))
      );
    });
}

/**
 * Whether a worktree has something that is in no commit, or half done.
 * @param folder - The worktree.
 * @param checkout - Its repo: another worktree may be inside this one.
 * @param programs - How to run git.
 * @returns True if so or in doubt. What git ignores does not count.
 * @example await isDirty("/work/list", checkout, programs)
 */
export async function isDirty(
  folder: string,
  checkout: Checkout,
  programs: Programs,
): Promise<boolean> {
  const holdsOther = checkout.worktrees.some(
    ({ path }) => path !== folder && isInside(folder, path),
  );

  if (holdsOther) return true;
  const [status, index, gitFolder] = await Promise.all([
    git(programs, folder, [
      "status",
      "--porcelain",
      "--untracked-files=normal",
      "--ignore-submodules=none",
    ]),
    git(programs, folder, ["ls-files", "-v", "-s", "-z"]),
    git(programs, folder, ["rev-parse", "--absolute-git-dir"]),
  ]);

  return (
    status !== "" ||
    index === null ||
    gitFolder === null ||
    hasHidden(folder, index) ||
    HALF_DONE.some((name) => existsSync(join(gitFolder, name)))
  );
}

/**
 * Whether the last commit of a worktree is part of one of the merged PRs of its topic, for a
 * branch that GitHub deleted after the merge.
 * @param worktree - Its folder and its branch.
 * @param merged - Those GitHub is asked about.
 * @param programs - How to run git and gh.
 * @returns False if GitHub does not say so.
 */
async function isInMergedPr(
  worktree: Worktree,
  merged: MergedPrs,
  programs: Programs,
): Promise<boolean> {
  const gh = programs.find("gh");
  if (gh === null) return false;

  for (const number of merged.numbers) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- there is almost always only one
    const { code, stdout } = await run(
      gh,
      ["api", `repos/${merged.repo}/pulls/${number}`],
      { cwd: "/", env: programs.env, ...LIMITS },
    );

    let data: unknown = null;
    try {
      data = JSON.parse(code === 0 ? stdout : "");
    } catch {
      continue;
    }

    if (!isObject(data) || data.merged !== true || !isObject(data.head)) {
      continue;
    }

    const { ref, sha } = data.head;
    if (ref !== worktree.branch || typeof sha !== "string") continue;
    if (!COMMIT.test(sha)) continue;
    const isPart = ["merge-base", "--is-ancestor", "HEAD", sha];
    // oxlint-disable-next-line eslint/no-await-in-loop -- there is almost always only one
    if ((await git(programs, worktree.path, isPart)) !== null) return true;
  }

  return false;
}

/**
 * Whether a worktree has commits that are not on GitHub.
 * @param worktree - Its folder and its branch.
 * @param merged - The merged PRs of its topic.
 * @param programs - How to run git and gh.
 * @returns True if so or in doubt.
 * @example await isUnpushed(worktree, { repo: "acme/widgets", numbers: [8] }, programs)
 */
export async function isUnpushed(
  worktree: Worktree,
  merged: MergedPrs,
  programs: Programs,
): Promise<boolean> {
  const missing = await git(programs, worktree.path, [
    "rev-list",
    "--count",
    "HEAD",
    "--not",
    "--remotes=origin",
  ]);

  if (missing === "0") return false;

  return missing === null || !(await isInMergedPr(worktree, merged, programs));
}

/**
 * The branch a worktree left for something half done: meanwhile git says it is on none.
 * @param folder - The worktree.
 * @param programs - How to run git.
 * @returns Its name, or null.
 * @example await leftBranch("/work/list", programs) // "feat/list"
 */
export async function leftBranch(
  folder: string,
  programs: Programs,
): Promise<string | null> {
  const gitFolder = await git(programs, folder, [
    "rev-parse",
    "--absolute-git-dir",
  ]);

  if (gitFolder === null) return null;
  const file = LEFT_BRANCH.map((name) => join(gitFolder, name)).find((one) =>
    existsSync(one),
  );

  return file === undefined
    ? null
    : readFileSync(file, "utf8").trim().replace("refs/heads/", "");
}
