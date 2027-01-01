/**
 * @file The last reading of each repo, kept in the cache of the user: a panel that opens shows
 * it at once, while it reads GitHub again.
 */
import { isObject } from "./json.js";
import { readKept, writeKept } from "./kept-file.js";
import type { RepoData } from "./repos.js";

/** What is kept of a repo. */
export interface KeptRepo {
  /** The checkout it was read from. */
  path: string;
  /** When, in milliseconds. */
  at: number;
  data: RepoData;
}

/** Where they are kept while the panel does not run. Neither throws. */
export interface ReposKeeper {
  read: () => Map<string, KeptRepo>;
  write: (repos: ReadonlyMap<string, KeptRepo>) => void;
}

const FOLDER = "repos";

/** How old one may be to be shown: from before, too much changed. */
const LIMIT_MS = 2_592_000_000;

/**
 * Whether something read from the file is one of them. Its data is not looked at: only this
 * version of the panel wrote it.
 * @param value - It.
 * @param now - The time.
 * @returns False too if it is too old, or from later than now.
 */
function isKept(value: unknown, now: number): value is KeptRepo {
  if (!isObject(value) || !isObject(value.data)) return false;
  const { path, at } = value;

  return (
    typeof path === "string" &&
    typeof at === "number" &&
    at <= now &&
    now - at < LIMIT_MS
  );
}

/**
 * The file of a panel.
 * @param env - It says where the cache is.
 * @param port - The one of the panel: another one, open for a while, has its own.
 * @param version - Of the panel: what another one wrote may have another shape.
 * @returns How to read and write it.
 * @example keptRepos(process.env, 4790, "0.4.0").read()
 */
export function keptRepos(
  env: NodeJS.ProcessEnv,
  port: number,
  version: string,
): ReposKeeper {
  const name = `${port}.json`;

  return {
    read: () => {
      const file = readKept(env, FOLDER, name);
      if (!isObject(file) || file.version !== version) return new Map();
      const repos = isObject(file.repos) ? file.repos : {};
      const now = Date.now();

      return new Map(
        Object.entries(repos).filter((entry): entry is [string, KeptRepo] =>
          isKept(entry[1], now),
        ),
      );
    },
    write: (repos) => {
      // NOTE: if it cannot be written, the next one opens as the first time.
      writeKept(env, FOLDER, name, {
        version,
        repos: Object.fromEntries(repos),
      });
    },
  };
}
