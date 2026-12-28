/**
 * @file What git ignores in a worktree and would go with it, for the person to look at before.
 * What an install or a build makes again, and what the main checkout also has, is left out.
 */
import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { gitIn } from "./loss.js";
import type { Programs } from "./programs.js";

/** What closing would delete and git does not have. */
export interface ClosePreview {
  /** Paths from the worktree; those of folders end with `/`. */
  ignored: string[];
  /** How many there are besides those. */
  more: number;
}

/** The folders that are made again. */
const MADE = new Set([
  "node_modules",
  "dist",
  "build",
  "bundle",
  ".next",
  "coverage",
  ".cache",
  ".turbo",
  ".parcel-cache",
  ".vite",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
]);

/** The most paths that are told. */
const MOST = 20;

/** How many files and folders are compared with the main checkout; the rest are told. */
const COMPARED = 5000;

/** The largest file that is compared. */
const LARGEST = 20_000_000;

/** How `git status` marks what it ignores. */
const IGNORED = "!! ";

/** How many more may be compared. */
interface Budget {
  left: number;
}

/**
 * Whether a file, or everything in a folder, is the same in another place.
 * @param path - It.
 * @param other - Where the same may be.
 * @param budget - It goes down with each one that is compared.
 * @returns False too if it cannot be read or is too much.
 */
async function isCopy(
  path: string,
  other: string,
  budget: Budget,
): Promise<boolean> {
  budget.left -= 1;
  if (budget.left < 0) return false;

  try {
    const [mine, theirs] = await Promise.all([lstat(path), lstat(other)]);
    if (mine.isSymbolicLink() && theirs.isSymbolicLink()) {
      return (await readlink(path)) === (await readlink(other));
    }

    if (mine.isFile() && theirs.isFile()) {
      if (mine.size !== theirs.size || mine.size > LARGEST) return false;
      const [one, two] = await Promise.all([readFile(path), readFile(other)]);

      return one.equals(two);
    }

    if (!mine.isDirectory() || !theirs.isDirectory()) return false;
    for (const name of await readdir(path)) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the first difference ends it
      if (!(await isCopy(join(path, name), join(other, name), budget))) {
        return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * What git ignores in a worktree, without what is made again or is also in the main checkout.
 * @param folder - The worktree.
 * @param main - The main checkout.
 * @param programs - How to run git.
 * @returns The first ones, and how many more there are; null if git cannot tell.
 * @example await previewOf("/work/list", "/work/widgets", programs)
 */
export async function previewOf(
  folder: string,
  main: string,
  programs: Programs,
): Promise<ClosePreview | null> {
  const status = await gitIn(folder, programs, [
    "status",
    "--porcelain",
    "-z",
    "--untracked-files=normal",
    "--ignored=traditional",
  ]);

  if (status === null) return null;
  const paths = status
    .split("\0")
    .filter((entry) => entry.startsWith(IGNORED))
    .map((entry) => entry.slice(IGNORED.length))
    .filter(
      (path) =>
        !path
          .split("/")
          .slice(0, -1)
          .some((name) => MADE.has(name)),
    );

  const budget = { left: COMPARED };
  const own: string[] = [];
  for (const path of paths) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- they share what may be compared
    if (!(await isCopy(join(folder, path), join(main, path), budget))) {
      own.push(path);
    }
  }

  return {
    ignored: own.slice(0, MOST),
    more: Math.max(0, own.length - MOST),
  };
}
