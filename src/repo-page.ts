/** @file The page of each repo: the same for all, but for what the phone keeps in its icon. */
import { nameOfRepo, pathOfRepo, repoAt } from "./address.js";
import { readConfig } from "./config.js";
import { readFiles, type PageFile } from "./files.js";
import { STATUS } from "./http.js";
import { isObject } from "./json.js";

/** What the phone reads to make the icon. */
const MANIFEST = "/manifest.webmanifest";

/** What the page has for any repo. */
const LINK = `href="${MANIFEST}"`;
const TITLE = `name="apple-mobile-web-app-title" content="Temas"`;

/** An address that may be of a repo that is not in the panel any more. */
const SHAPE = /^\/(?!api(?:\/|$))[\w-]+(?:\/[\w.-]+)?\/?$/u;

/** A file and the code it is answered with. */
export type Found = PageFile & { status: number };

/**
 * The page of a repo: an icon made from it keeps its name and opens it.
 * @param page - The one for all.
 * @param repo - Its name, one that `repoAt` found: only letters, digits and `.`, `-`, `_`, `/`.
 * @returns It.
 */
function pageOfRepo(page: PageFile, repo: string): PageFile {
  const own = `href="${MANIFEST}?repo=${encodeURIComponent(repo)}"`;
  const title = TITLE.replace("Temas", nameOfRepo(repo));
  const body = page.body
    .toString("utf8")
    .replace(LINK, own)
    .replace(TITLE, title);

  return { ...page, body: Buffer.from(body) };
}

/**
 * What the phone reads to make the icon of a repo.
 * @param file - The one for all.
 * @param repo - Its name.
 * @param repos - Those of the panel.
 * @returns It.
 */
function manifestOfRepo(
  file: PageFile,
  repo: string,
  repos: readonly string[],
): PageFile {
  const data: unknown = JSON.parse(file.body.toString("utf8"));
  const name = nameOfRepo(repo);
  const path = pathOfRepo(repo, repos);
  const own = { name, short_name: name, id: path, start_url: path };

  return {
    ...file,
    body: Buffer.from(JSON.stringify({ ...(isObject(data) && data), ...own })),
  };
}

/** The files of the page, for each repo of the settings. */
export class Pages {
  readonly #files: ReadonlyMap<string, PageFile> = readFiles();

  readonly #env: NodeJS.ProcessEnv;

  /**
   * Reads the files.
   * @param env - Where the settings are.
   */
  constructor(env: NodeJS.ProcessEnv) {
    this.#env = env;
  }

  /**
   * Finds what an address gives.
   * @param path - It.
   * @param asked - The repo it is asked for, if any.
   * @returns Null if it is not a file nor could be a repo. One that is not in the panel is not
   *   found, but the page comes all the same: it says so.
   * @example pages.find("/widgets", null)?.status // 200
   */
  find(path: string, asked: string | null): Found | null {
    const file = this.#files.get(path);
    if (file !== undefined) {
      const names = path === MANIFEST && asked !== null ? this.#names() : [];
      const repo = repoAt(asked ?? "", names);
      const own = repo === null ? file : manifestOfRepo(file, repo, names);

      return { ...own, status: STATUS.ok };
    }

    const page = this.#files.get("/");
    if (page === undefined || !SHAPE.test(path)) return null;
    const repo = repoAt(path, this.#names());

    return repo === null
      ? { ...page, status: STATUS.notFound }
      : { ...pageOfRepo(page, repo), status: STATUS.ok };
  }

  /**
   * The repos of the settings, also those that cannot be used.
   * @returns Their names; none if the settings cannot be read, which the page tells.
   */
  #names(): string[] {
    try {
      const { repos, repoProblems } = readConfig(this.#env);

      return [...Object.keys(repos), ...Object.keys(repoProblems)];
    } catch {
      return [];
    }
  }
}
