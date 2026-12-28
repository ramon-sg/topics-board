/**
 * @file Small files the panel keeps for itself in the cache of the user. Losing one is never
 * an error: what cannot be read is as if it was not there.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cacheFolder, isSafeCache } from "./issue-flow.js";

/** Only the user reads it. */
const OWN_FILE = 0o600;

/**
 * Reads one.
 * @param env - It says where the cache is.
 * @param folder - The folder of the panel where it is.
 * @param name - Its name.
 * @returns What it has, in JSON; undefined if there is none, or it cannot be trusted.
 * @example readKept(process.env, "link", "ports.json")
 */
export function readKept(
  env: NodeJS.ProcessEnv,
  folder: string,
  name: string,
): unknown {
  const path = cacheFolder(env, folder);
  if (!isSafeCache(path)) return undefined;
  try {
    return JSON.parse(readFileSync(join(path, name), "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * Writes one whole: it takes its name once it is complete.
 * @param env - It says where the cache is.
 * @param folder - The folder of the panel where it goes.
 * @param name - Its name.
 * @param data - What to keep.
 * @returns False if it could not be written.
 * @example writeKept(process.env, "link", "ports.json", [4790])
 */
export function writeKept(
  env: NodeJS.ProcessEnv,
  folder: string,
  name: string,
  data: unknown,
): boolean {
  const path = cacheFolder(env, folder);
  if (!isSafeCache(path)) return false;
  const temporary = join(path, `${name}.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, `${JSON.stringify(data)}\n`, {
      flag: "wx",
      mode: OWN_FILE,
    });
    renameSync(temporary, join(path, name));

    return true;
  } catch {
    return false;
  } finally {
    rmSync(temporary, { force: true });
  }
}
