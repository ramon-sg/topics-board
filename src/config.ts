/**
 * @file `~/.config/agent-kitchen/board.json`: the settings of the panel and where each repo
 * is. `issue-flow` writes it too, so both take the lock `board.json.lock`, what one does not
 * know survives the other, and the file is replaced whole.
 */
import { randomUUID } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isObject } from "./json.js";
import { tryLock } from "./lock.js";
import { messages } from "./messages.js";

/** The terminals a topic can open in. */
export const TERMINALS = ["auto", "cmux", "default"] as const;

/** How much Claude may do without asking in a repo. */
export const PERMISSIONS = ["auto", "free"] as const;

/** A repo of this computer. */
export interface RepoConfig {
  /** Its main checkout, with `~` opened. */
  path: string;
  permissions: (typeof PERMISSIONS)[number];
}

/** The file, read. */
export interface Config {
  slots: number;
  port: number;
  terminal: (typeof TERMINALS)[number];
  tailscale: boolean;
  startAtLogin: boolean;
  /** By `owner/name`, as written. */
  repos: Record<string, RepoConfig>;
  /** Why each repo that cannot be used is not in `repos`, by `owner/name`, for the user. */
  repoProblems: Record<string, string>;
}

/** The settings that are changed from here: all but the repos. */
export type Settings = Omit<Config, "repos" | "repoProblems">;

/** What may be changed at once. */
export type ConfigChange = Partial<Settings> & {
  /** Those of some repos that are already in the file. */
  permissions?: Record<string, RepoConfig["permissions"]>;
};

/** The file cannot be used as it is; the message says why. */
export class ConfigError extends Error {}

/** The settings of a file that says nothing. Publishing and starting at login are off. */
const DEFAULTS: Settings = {
  slots: 10,
  port: 4780,
  terminal: "auto",
  tailscale: false,
  startAtLogin: false,
};

/** The most topics worked on at once. */
export const MAX_SLOTS = 20;

/** The lowest port a user may listen on. */
export const MIN_PORT = 1024;

/** The highest port there is. */
export const MAX_PORT = 65_535;

/** How many links a symlink is followed through before it counts as a loop. */
const LINKS = 40;

/** The bits of a file's mode that are its permissions. */
const MODE_BITS = 0o777;

/** The permissions of a new file: only the user's. */
const OWN_FILE = 0o600;

/** The permissions of its folder, when it is made: only the user's. */
const OWN_FOLDER = 0o700;

/** How long another writer is waited for. */
const WAIT_MS = 3000;

/** The shortest pause between two tries of the lock; up to three times it, at random. */
const PAUSE_MS = 50;

/**
 * The home folder.
 * @param env - The environment.
 * @returns It.
 * @example homeOf({ HOME: "/home/ana" }) // "/home/ana"
 */
export function homeOf(env: NodeJS.ProcessEnv): string {
  return env.HOME || homedir();
}

/**
 * Where the file is. As the XDG spec says, an `XDG_CONFIG_HOME` that is empty or relative is
 * ignored.
 * @param env - Its `XDG_CONFIG_HOME` and `HOME` are used.
 * @returns The path.
 * @example boardFile({ HOME: "/home/ana" }) // "/home/ana/.config/agent-kitchen/board.json"
 */
export function boardFile(env: NodeJS.ProcessEnv): string {
  const xdg = env.XDG_CONFIG_HOME;
  const config =
    xdg !== undefined && isAbsolute(xdg) ? xdg : join(homeOf(env), ".config");

  return join(config, "agent-kitchen", "board.json");
}

/**
 * The key of a repo among those of the file: GitHub ignores case.
 * @param repos - Any object keyed by `owner/name`.
 * @param repo - The one wanted.
 * @returns The key as written there, or undefined.
 * @example repoKey({ "Acme/Widgets": {} }, "acme/widgets") // "Acme/Widgets"
 */
export function repoKey(
  repos: Record<string, unknown>,
  repo: string,
): string | undefined {
  const wanted = repo.toLowerCase();

  return Object.keys(repos).find((key) => key.toLowerCase() === wanted);
}

/**
 * The file, parsed but not validated.
 * @param file - Its path.
 * @returns It; empty if there is none.
 * @throws ConfigError if it cannot be read or is not a JSON object.
 */
function readData(file: string): Record<string, unknown> {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") return {};
    throw new ConfigError(messages.config.unreadable(file, message));
  }

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ConfigError(messages.config.notJson(file));
  }

  if (!isObject(data)) throw new ConfigError(messages.config.notObject(file));

  return data;
}

/** Says that a field of the file is not what it should. */
type Refuse = (field: string, expected: string) => never;

/**
 * A field that is a whole number within bounds.
 * @param value - What is written.
 * @param field - Its name.
 * @param bounds - The lowest and highest.
 * @param refuse - Says it is wrong.
 * @returns The number.
 */
function integer(
  value: unknown,
  field: string,
  bounds: readonly [number, number],
  refuse: Refuse,
): number {
  const [min, max] = bounds;

  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : refuse(field, messages.expected.integer(min, max));
}

/**
 * A field that is one of a few words.
 * @param value - What is written.
 * @param field - Its name.
 * @param values - The words.
 * @param refuse - Says it is wrong.
 * @returns The word.
 */
function oneOf<T extends string>(
  value: unknown,
  field: string,
  values: readonly T[],
  refuse: Refuse,
): T {
  return (
    values.find((known) => known === value) ??
    refuse(field, messages.expected.oneOf(values))
  );
}

/**
 * A field that is true or false.
 * @param value - What is written.
 * @param field - Its name.
 * @param refuse - Says it is wrong.
 * @returns It.
 */
function flag(value: unknown, field: string, refuse: Refuse): boolean {
  return typeof value === "boolean"
    ? value
    : refuse(field, messages.expected.boolean);
}

/**
 * One repo of the file.
 * @param key - Its `owner/name`.
 * @param entry - What is written.
 * @param env - The environment, which says where the home is.
 * @param refuse - Says a field is wrong.
 * @returns It, with `~` opened.
 */
function repoOf(
  key: string,
  entry: unknown,
  env: NodeJS.ProcessEnv,
  refuse: Refuse,
): RepoConfig {
  const field = `repos.${key}`;
  if (!isObject(entry)) return refuse(field, messages.expected.object);
  const { path: written, permissions = "auto" } = entry;
  let path = typeof written === "string" ? written : "";
  if (path === "~") path = homeOf(env);
  else if (path.startsWith("~/")) path = join(homeOf(env), path.slice(2));
  if (!isAbsolute(path)) {
    return refuse(`${field}.path`, messages.expected.path);
  }

  return {
    path,
    permissions: oneOf(
      permissions,
      `${field}.permissions`,
      PERMISSIONS,
      refuse,
    ),
  };
}

/**
 * The repos of the file, apart those that cannot be used, so one does not stop the others.
 * Of two keys that differ only in case, the first one counts, as in `issue-flow`.
 * @param value - What is written.
 * @param env - The environment.
 * @param refuse - Says a field is wrong.
 * @returns The good ones, and what is wrong with the rest.
 * @throws ConfigError if it is not an object.
 */
function reposOf(
  value: unknown,
  env: NodeJS.ProcessEnv,
  refuse: Refuse,
): Pick<Config, "repos" | "repoProblems"> {
  if (!isObject(value)) return refuse("repos", messages.expected.object);
  const repos: Array<[string, RepoConfig]> = [];
  const problems: Array<[string, string]> = [];
  for (const [key, entry] of Object.entries(value)) {
    if (repoKey(value, key) !== key) continue;
    try {
      repos.push([key, repoOf(key, entry, env, refuse)]);
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      problems.push([key, error.message]);
    }
  }

  return {
    repos: Object.fromEntries(repos),
    repoProblems: Object.fromEntries(problems),
  };
}

/**
 * Validates the file and fills in what it does not say.
 * @param data - The file, parsed.
 * @param file - Its path, for the errors.
 * @param env - The environment.
 * @returns It.
 * @throws ConfigError naming the first setting that is wrong.
 */
function configOf(
  data: Record<string, unknown>,
  file: string,
  env: NodeJS.ProcessEnv,
): Config {
  /**
   * Refuses a field.
   * @param field - Its name.
   * @param expected - What it should be.
   * @throws ConfigError always.
   */
  const refuse: Refuse = (field, expected) => {
    throw new ConfigError(messages.config.invalid(file, field, expected));
  };

  const {
    slots = DEFAULTS.slots,
    port = DEFAULTS.port,
    terminal = DEFAULTS.terminal,
    tailscale = DEFAULTS.tailscale,
    startAtLogin = DEFAULTS.startAtLogin,
    repos = {},
  } = data;

  return {
    slots: integer(slots, "slots", [1, MAX_SLOTS], refuse),
    port: integer(port, "port", [MIN_PORT, MAX_PORT], refuse),
    terminal: oneOf(terminal, "terminal", TERMINALS, refuse),
    tailscale: flag(tailscale, "tailscale", refuse),
    startAtLogin: flag(startAtLogin, "startAtLogin", refuse),
    ...reposOf(repos, env, refuse),
  };
}

/**
 * Reads the file. A missing one gives the defaults.
 * @param env - The environment, which says where the file and the home are.
 * @returns It.
 * @throws ConfigError if it cannot be used, naming the field that is wrong. A repo that
 *   is wrong is told in `repoProblems` instead.
 * @example readConfig(process.env).port // 4780
 */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const file = boardFile(env);

  return configOf(readData(file), file, env);
}

/**
 * The file a path leads to through its symlinks, even if that file is not there yet.
 * @param file - The path.
 * @returns The file to write.
 * @throws Error on a loop of links.
 */
function targetOf(file: string): string {
  let path = file;
  for (let link = 0; link < LINKS; link += 1) {
    try {
      if (!lstatSync(path).isSymbolicLink()) return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return path;
      throw error;
    }

    path = resolve(realpathSync(dirname(path)), readlinkSync(path));
  }

  throw new Error(`ELOOP: ${file}`);
}

/**
 * Writes the file whole, in a temporary one beside it that takes its name, so it is never
 * read half written. A symlink stays and its target is written, with the permissions it
 * had; a new file is only the user's.
 * @param file - Its path.
 * @param data - All of it.
 * @throws Error if it cannot be written.
 */
function writeData(file: string, data: Record<string, unknown>): void {
  const target = targetOf(file);
  mkdirSync(dirname(target), { recursive: true, mode: OWN_FOLDER });
  let mode = OWN_FILE;
  try {
    mode = statSync(target).mode & MODE_BITS;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, {
      flag: "wx",
      mode: OWN_FILE,
    });
    chmodSync(temporary, mode);
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/**
 * Runs something while no other process writes the file.
 * @param file - The path of the file.
 * @param body - What to run.
 * @returns What it gives.
 * @throws ConfigError if the lock stays; Error if the folder cannot be written.
 */
async function locked<T>(file: string, body: () => T): Promise<T> {
  const folder = dirname(file);
  mkdirSync(folder, { recursive: true, mode: OWN_FOLDER });
  // NOTE: tryLock would take a folder that cannot be written for a lock that is held.
  accessSync(folder, constants.W_OK);
  const lock = `${file}.lock`;
  const until = Date.now() + WAIT_MS;

  while (!tryLock(lock)) {
    if (Date.now() > until) throw new ConfigError(messages.config.busy(lock));
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try waits for the one before
    await sleep(PAUSE_MS * (1 + 2 * Math.random()));
  }

  try {
    return body();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

/**
 * The repos of the file with other permissions, and all else in them as written.
 * @param written - What the file says of them.
 * @param permissions - The new ones.
 * @returns A copy.
 * @throws ConfigError if a repo is not there.
 */
function withPermissions(
  written: unknown,
  permissions: NonNullable<ConfigChange["permissions"]>,
): Record<string, unknown> {
  const repos = isObject(written) ? written : {};
  const changes = new Map<string, unknown>();
  for (const [repo, value] of Object.entries(permissions)) {
    const key = repoKey(repos, repo);
    const entry = key === undefined ? null : repos[key];
    if (key === undefined || !isObject(entry)) {
      throw new ConfigError(messages.config.unknownRepo(repo));
    }

    changes.set(key, { ...entry, permissions: value });
  }

  return Object.fromEntries(
    Object.entries(repos).map(([key, entry]) => [
      key,
      changes.get(key) ?? entry,
    ]),
  );
}

/**
 * Changes settings in the file and keeps everything else as written. Of the repos only the
 * permissions change; any key that is not a setting is ignored.
 * @param env - The environment, which says where the file and the home are.
 * @param change - The settings to write.
 * @returns The file as it is now.
 * @throws ConfigError if a value or the file is not valid, or it cannot be written; nothing
 *   is written then.
 * @example updateConfig(process.env, { slots: 4 })
 */
export async function updateConfig(
  env: NodeJS.ProcessEnv,
  change: ConfigChange,
): Promise<Config> {
  const file = boardFile(env);
  const { permissions } = change;
  const settings = Object.fromEntries(
    Object.entries(change).filter(
      ([key, value]) => Object.hasOwn(DEFAULTS, key) && value !== undefined,
    ),
  );

  try {
    return await locked(file, () => {
      const written = readData(file);
      const data = {
        ...written,
        ...settings,
        ...(permissions !== undefined && {
          repos: withPermissions(written.repos, permissions),
        }),
      };

      const config = configOf(data, file, env);
      writeData(file, data);

      return config;
    });
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new ConfigError(messages.config.unwritable(file, reason));
  }
}
