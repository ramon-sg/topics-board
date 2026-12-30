/**
 * @file The address of each repo in the panel. The server, the page and the app use it, so it
 * needs nothing of any of them.
 */

/** A name that can be an address by itself: with a dot it could be one of the files. */
const PLAIN = /^[\w-]+$/u;

/** The name GitHub gives a repo, and nothing else: it goes in an address and in HTML. */
export const REPO = /^[\w.-]+\/[\w.-]+$/u;

/** Where the addresses that are not a page are. */
const API = "api";

/**
 * The name of a repo without its owner.
 * @param repo - `owner/name`.
 * @returns It.
 * @example nameOfRepo("acme/widgets") // "widgets"
 */
export function nameOfRepo(repo: string): string {
  return repo.split("/").at(-1) ?? repo;
}

/**
 * Finds the repo of an address.
 * @param path - It.
 * @param repos - Those of the panel, in the order of the settings.
 * @returns Its name; null if it is of none. With two of the same name, the short address is of
 *   the first, so one that is added later does not take it.
 * @example repoAt("/widgets", ["acme/widgets"]) // "acme/widgets"
 */
export function repoAt(path: string, repos: readonly string[]): string | null {
  const wanted = path.replace(/^\//u, "").replace(/\/$/u, "").toLowerCase();
  if (wanted === "" || wanted === API) return null;
  const known = repos.filter((repo) => REPO.test(repo));
  const whole = known.find((repo) => repo.toLowerCase() === wanted);
  const short = known.find(
    (repo) =>
      PLAIN.test(nameOfRepo(repo)) && nameOfRepo(repo).toLowerCase() === wanted,
  );

  return whole ?? short ?? null;
}

/**
 * The address of a repo in the panel.
 * @param repo - `owner/name`.
 * @param repos - Those of the panel, in the order of the settings.
 * @returns Its name alone, or with its owner if that is of another one or cannot be used.
 * @example pathOfRepo("acme/widgets", ["acme/widgets"]) // "/widgets"
 */
export function pathOfRepo(repo: string, repos: readonly string[]): string {
  const short = `/${nameOfRepo(repo)}`;

  return repoAt(short, repos) === repo ? short : `/${repo}`;
}
