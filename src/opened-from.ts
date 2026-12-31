/** @file The repo the panel is opened from: its page is the one to show. */
import { existsSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { pathOfRepo } from "./address.js";
import { ConfigError, readConfig, updateConfig } from "./config.js";

/** Where a repo keeps its topics. */
const TOPICS = join("docs", "topics");

/** What is known of the folder a command runs in. */
export interface OpenedFrom {
  /** The address of the page of its repo; empty if it is of none of the panel. */
  path: string;
  /** Whether it has topics and the panel does not know it. */
  isUnknown: boolean;
}

/**
 * The repo of the panel that a folder is in.
 * @param env - Where the settings are.
 * @param cwd - The folder.
 * @returns Its name and its page; null if it is in none, or the settings cannot be used.
 * @throws Error if it could not for a reason nobody expects.
 * @example repoHere(process.env) // { name: "acme/widgets", path: "/widgets" }
 */
export function repoHere(
  env: NodeJS.ProcessEnv,
  cwd = process.cwd(),
): { name: string; path: string } | null {
  try {
    const { names, repos } = readConfig(env);
    const here = realpathSync(cwd);
    const name = names.find((one) => {
      const path = repos[one]?.path;
      if (path === undefined || !existsSync(path)) return false;
      const root = realpathSync(path);

      return here === root || here.startsWith(root + sep);
    });

    return name === undefined ? null : { name, path: pathOfRepo(name, names) };
  } catch (error) {
    if (error instanceof ConfigError) return null;
    throw error;
  }
}

/**
 * Finds the repo of the folder a command runs in, and notes it as the one to show first.
 * @param env - Where the settings are.
 * @param cwd - The folder.
 * @returns Its page.
 * @throws Error if it could not for a reason nobody expects.
 * @example (await openedFrom(process.env)).path // "/widgets"
 */
export async function openedFrom(
  env: NodeJS.ProcessEnv,
  cwd = process.cwd(),
): Promise<OpenedFrom> {
  const own = repoHere(env, cwd);
  if (own === null) {
    return { path: "", isUnknown: existsSync(join(cwd, TOPICS)) };
  }

  try {
    if (readConfig(env).current !== own.name) {
      await updateConfig(env, { current: own.name });
    }
  } catch (error) {
    // NOTE: only which one is shown first is lost.
    if (!(error instanceof ConfigError)) throw error;
  }

  return { path: own.path, isUnknown: false };
}

/**
 * The page of the repo a command runs in, noted as the one to show first.
 * @param env - Where the settings are.
 * @returns Its address in the panel; empty if it is of none.
 * @throws Error if it could not for a reason nobody expects.
 * @example await pageHere(process.env) // "/widgets"
 */
export async function pageHere(env: NodeJS.ProcessEnv): Promise<string> {
  return (await openedFrom(env)).path;
}
