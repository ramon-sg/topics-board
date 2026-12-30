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
 * Finds the repo of the folder a command runs in, and notes it as the one to show first.
 * @param env - Where the settings are.
 * @param cwd - The folder.
 * @returns Its page. The settings that cannot be used only make it unknown.
 * @throws Error if it could not for a reason nobody expects.
 * @example (await openedFrom(process.env)).path // "/widgets"
 */
export async function openedFrom(
  env: NodeJS.ProcessEnv,
  cwd = process.cwd(),
): Promise<OpenedFrom> {
  const isUnknown = existsSync(join(cwd, TOPICS));
  try {
    const { names, repos, current } = readConfig(env);
    const here = realpathSync(cwd);
    const own = names.find((name) => {
      const path = repos[name]?.path;
      if (path === undefined || !existsSync(path)) return false;
      const root = realpathSync(path);

      return here === root || here.startsWith(root + sep);
    });

    if (own === undefined) return { path: "", isUnknown };
    if (own !== current) await updateConfig(env, { current: own });

    return { path: pathOfRepo(own, names), isUnknown: false };
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;

    return { path: "", isUnknown: false };
  }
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
