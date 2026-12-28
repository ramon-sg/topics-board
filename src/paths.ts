/** @file Compares folders by where they really are. */
import { realpathSync } from "node:fs";
import { sep } from "node:path";

/**
 * Whether a path is a folder or something in it.
 * @param folder - The one that may hold it.
 * @param path - What is looked for.
 * @returns True if so. Both have to be real paths.
 * @example isInside("/work/list", "/work/list/src") // true
 */
export function isInside(folder: string, path: string): boolean {
  return path === folder || path.startsWith(`${folder}${sep}`);
}

/**
 * The path of something without symlinks, written as on disk.
 * @param path - Any path.
 * @returns It, or the same one if it is not there.
 * @example realPath("/tmp") // "/private/tmp"
 */
export function realPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}
