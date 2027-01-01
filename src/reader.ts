/**
 * @file The state of the panel: reads the settings, the repos and this computer, one read at
 * a time, and keeps the last good reading of each repo. What is slow or fails is told and
 * never hides the rest.
 */
import { buildBoard, type Board, type Card } from "./board.js";
import type { Workspaces } from "./cmux.js";
import type { Config, RepoConfig, Settings } from "./config.js";
import type { BoardInput, Workspace } from "./places.js";
import { withoutPaths } from "./problems.js";
import type { KeptRepo, ReposKeeper } from "./kept-repos.js";
import type { RepoData, RepoProblem } from "./repos.js";
import type { Session } from "./sessions.js";
import { Starting } from "./starting.js";
import { Turns } from "./turns.js";
import type { Checkout } from "./worktrees.js";

/** Where everything is read from. */
export interface Sources {
  /** Throws a ConfigError if the settings cannot be used. */
  config: () => Config;
  repo: (repo: string, path: string) => Promise<RepoData | RepoProblem>;
  checkouts: (
    repos: Record<string, RepoConfig>,
  ) => Promise<Record<string, Checkout>>;
  sessions: () => Session[];
  workspaces: () => Promise<Workspaces>;
  home: string;
  /** Where the panel is published in the tailnet; null if it is not. */
  link: () => string | null;
  /** The version of the panel. */
  version: string;
}

/** A repo of the settings, as the page shows it. */
export interface StateRepo {
  repo: string;
  permissions: RepoConfig["permissions"];
  /** When what is shown of it was read; null if it never could be. */
  readAt: string | null;
  /** Whether the last try failed, and what is shown is from before. */
  stale: boolean;
}

/** What the page gets. */
export interface State extends Board {
  /** Whether a read goes on that takes long: something newer will come. */
  refreshing: boolean;
  settings: Settings;
  /** Why the settings cannot be read now; those shown are from before. */
  settingsProblem: string | null;
  /** The address of the panel for the phone; null if it is not published. */
  link: string | null;
  /** The version of the panel: a page of another one loads itself again. */
  version: string;
  repos: StateRepo[];
  /** Every repo of the settings in their order, also those that cannot be used. */
  names: string[];
  /** The repo the panel was last opened from; null if it is not known. */
  current: string | null;
}

/** How long things are waited for, in milliseconds. */
export interface ReaderTimes {
  /** For a read, before answering with what there is. */
  waitMs: number;
  /** How old a read may be to answer with it. */
  reuseMs: number;
}

/** The last things known of a repo. */
interface Reading {
  path: string;
  good: { data: RepoData; at: number } | null;
  problem: RepoProblem | null;
  /** Whether it is what was kept from before the panel opened, and was not read since. */
  isKept: boolean;
}

const TIMES: ReaderTimes = { waitMs: 3000, reuseMs: 5000 };

/** How long the terminals are still shown while cmux does not answer. */
const KEEP_WORKSPACES_MS = 120_000;

/** A repo could not be read, and an action needs it; the message is for the user. */
export class UnreadError extends Error {}

/**
 * Waits for something for a while.
 * @param work - It. If it fails, it has ended.
 * @param ms - How long.
 * @returns Whether it ended in time.
 */
async function endsWithin(
  work: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);

    /** Tells that it ended. */
    const end = (): void => {
      clearTimeout(timer);
      resolve(true);
    };

    // oxlint-disable-next-line promise/prefer-await-to-then, promise/catch-or-return -- races a timer
    work.then(end, end);
  });
}

/**
 * What a state says, without what changes by itself with the time.
 * @param state - It.
 * @returns The same text for two states that show the same.
 */
function signatureOf(state: State): string {
  const now = Date.parse(state.readAt);

  return JSON.stringify({
    ...state,
    readAt: null,
    repos: state.repos.map((repo) => ({ ...repo, readAt: null })),
    cards: state.cards.map((card) => ({
      ...card,
      ageMs: card.ageMs === null ? null : now - card.ageMs,
    })),
  });
}

/** Reads everything and keeps it. There is one for the server. */
export class Reader {
  /** The topics being opened. */
  readonly starting: Starting;

  /** Called with the state each time it shows something else. */
  onChange: (state: State) => void = () => {};

  readonly #sources: Sources;

  readonly #times: ReaderTimes;

  readonly #full = new Turns(async () => this.#readAll());

  readonly #local = new Turns(async () => this.#readLocal());

  readonly #repos = new Map<string, Reading>();

  /** The reads of each repo, by its name and its checkout. */
  readonly #repoTurns = new Map<string, Turns<RepoData | RepoProblem>>();

  #config: Config | null = null;

  /** How many times the settings were written from here. */
  #writes = 0;

  #settingsProblem: string | null = null;

  #worktrees: Record<string, Checkout> = {};

  #sessions: Session[] = [];

  #workspaces: { list: Workspace[]; at: number } = { list: [], at: 0 };

  /** When the last whole read ended. */
  #doneAt: number | null = null;

  #isSlow = false;

  /** Whether this computer was read: before it, what was kept would show wrong places. */
  #hasLocal = false;

  readonly #keeper: ReposKeeper | null;

  #signature = "";

  /** Who waits for something to show. */
  #waiting: Array<() => void> = [];

  constructor(
    sources: Sources,
    times: ReaderTimes = TIMES,
    starting: Starting = new Starting(),
    keeper: ReposKeeper | null = null,
  ) {
    this.#keeper = keeper;
    for (const [repo, { path, data, at }] of keeper?.read() ?? []) {
      const good = { data, at };
      this.#repos.set(repo, { path, good, problem: null, isKept: true });
    }

    this.starting = starting;
    this.#sources = sources;
    this.#times = times;
  }

  /**
   * The state as it is known now, without reading anything.
   * @returns It; null if there is nothing to show yet.
   * @example reader.last()?.cards
   */
  last(): State | null {
    const config = this.#config;
    if (config === null) return null;
    const isPart = this.#isSlow || (this.#hasLocal && this.#hasKept(config));
    const hasSome = this.#doneAt !== null || (isPart && this.#repos.size > 0);
    if (!hasSome) return null;
    const {
      repos,
      repoProblems: _problems,
      names,
      current,
      app: _app,
      ...settings
    } = config;

    return {
      ...buildBoard(this.#input(config)),
      refreshing: this.#isSlow || this.#hasKept(config),
      settings,
      names,
      current,
      settingsProblem: this.#settingsProblem,
      link: this.#sources.link(),
      version: this.#sources.version,
      repos: Object.entries(repos).map(([repo, { permissions }]) => {
        const reading = this.#repos.get(repo);
        const at = reading?.good?.at;

        return {
          repo,
          permissions,
          readAt: at === undefined ? null : new Date(at).toISOString(),
          stale: at !== undefined && reading?.problem !== null,
        };
      }),
    };
  }

  /**
   * The state for a page that opens. It reads again if the last read is not of just now, and
   * waits a little for it.
   * @param reuseMs - How old the last read may be.
   * @returns The state, with `refreshing` if the read goes on.
   * @throws Error if there is nothing to show; a ConfigError if it is for the settings.
   * @example await reader.current()
   */
  async current(reuseMs = this.#times.reuseMs): Promise<State> {
    const age = Date.now() - (this.#doneAt ?? -Infinity);
    const known = this.last();
    if (known !== null && age < reuseMs && !this.#full.isRunning) return known;

    const read = this.#full.shared();
    // NOTE: with something to show there is nothing to wait for: the new comes by itself.
    const isDone =
      known?.refreshing !== true &&
      (await Promise.race([
        endsWithin(read, this.#times.waitMs),
        this.#kept(),
      ]));

    if (this.last() === null) {
      await Promise.race([
        read,
        new Promise<void>((resolve) => {
          this.#waiting.push(resolve);
        }),
      ]);
    }

    const state = this.last();
    if (state === null) throw new Error("nothing was read");

    return { ...state, refreshing: !isDone && this.#full.isRunning };
  }

  /**
   * Waits until what was kept can be shown.
   * @returns False, when it is; never without it.
   */
  async #kept(): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.#keeper === null || this.#doneAt !== null) return;
      this.#waiting.push(() => resolve(false));
    });
  }

  /**
   * Whether something of what was kept is still shown.
   * @param config - The settings.
   * @returns True if so.
   */
  #hasKept(config: Config): boolean {
    return Object.keys(config.repos).some(
      (repo) => this.#repos.get(repo)?.isKept === true,
    );
  }

  /** Writes down what was read of each repo. */
  #keep(): void {
    const all = new Map<string, KeptRepo>();
    for (const [repo, { path, good }] of this.#repos) {
      if (good !== null) all.set(repo, { path, ...good });
    }

    this.#keeper?.write(all);
  }

  /**
   * Reads again what an action needs: the repo of the topic and all that is on this computer,
   * nothing of it from before the call. Of the other repos the last good reading is used, for
   * the slots and worktrees their topics take. One that was never read nor failed is waited
   * for, once: until then nobody knows what its topics take.
   * @param repo - The one that lists the topic, which has to be read.
   * @returns What was read.
   * @throws UnreadError if that repo could not be read; ConfigError if the settings cannot.
   * @example await reader.fresh("acme/widgets")
   */
  async fresh(repo: string): Promise<BoardInput> {
    const { repos } = this.#readConfig();
    const path = repos[repo]?.path;
    const [read] = await Promise.all([
      path === undefined ? null : this.#turnsOf(repo, path).fresh(),
      this.#local.fresh(),
      ...Object.entries(repos)
        .filter(
          ([other]) =>
            other !== repo && this.#repos.get(other)?.isKept !== false,
        )
        .map(async ([other, { path: checkout }]) =>
          this.#turnsOf(other, checkout).shared(),
        ),
    ]);

    if (read !== null && "problem" in read) throw new UnreadError(read.problem);
    const config = this.#config ?? this.#readConfig();
    this.#settle(config);
    this.publish();

    return this.#input(config);
  }

  /**
   * Reads a repo and this computer again in the background. What fails is in the state.
   * @param repo - Its name.
   * @example reader.readRepoSoon("acme/widgets")
   */
  readRepoSoon(repo: string): void {
    void endsWithin(this.fresh(repo), 0);
  }

  /**
   * Reads everything in the background. What fails is in the state.
   * @param isNew - Whether one that already goes on is not enough.
   */
  readSoon(isNew = false): void {
    void endsWithin(isNew ? this.#full.fresh() : this.#full.shared(), 0);
  }

  /**
   * Reads what is on this computer in the background, without asking GitHub.
   */
  readLocalSoon(): void {
    void endsWithin(this.#local.shared(), 0);
  }

  /**
   * What was read last.
   * @returns It; null before the first read.
   * @example reader.input()?.sessions
   */
  input(): BoardInput | null {
    return this.#config === null ? null : this.#input(this.#config);
  }

  /**
   * Shows the settings that were just written.
   * @param config - Them.
   * @example reader.showConfig(await updateConfig(env, { slots: 4 }))
   */
  showConfig(config: Config): void {
    this.#writes += 1;
    this.#config = config;
    this.#settingsProblem = null;
    this.publish();
  }

  /**
   * Tells of the state if it shows something else than the last time.
   */
  publish(): void {
    const state = this.last();
    if (state === null) return;
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const show of waiting) show();
    const signature = signatureOf(state);
    if (signature === this.#signature) return;
    this.#signature = signature;
    this.onChange(state);
  }

  /**
   * What the board is made of, with the last good reading of each repo and, beside it, why
   * the newer one failed.
   * @param config - The settings.
   * @returns It.
   */
  #input(config: Config): BoardInput {
    const repos = Object.keys(config.repos).flatMap((repo) => {
      const reading = this.#repos.get(repo);

      return [reading?.good?.data, reading?.problem].filter((one) => !!one);
    });

    return {
      repos,
      sessions: this.#sessions,
      worktrees: this.#worktrees,
      workspaces: this.#workspaces.list,
      starting: this.starting.keys(),
      config,
      now: new Date(),
      home: this.#sources.home,
    };
  }

  /**
   * Reads the settings.
   * @returns Them.
   * @throws ConfigError if they cannot be used; what was known stays.
   */
  #readConfig(): Config {
    try {
      const config = this.#sources.config();
      this.#settingsProblem = null;

      return config;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.#settingsProblem = withoutPaths(reason, this.#sources.home);
      this.publish();
      throw error;
    }
  }

  /**
   * Reads everything.
   * @returns It.
   * @throws ConfigError if the settings cannot be used.
   */
  async #readAll(): Promise<BoardInput> {
    const { repos } = this.#readConfig();
    const slow = setTimeout(() => {
      this.#isSlow = true;
      this.publish();
    }, this.#times.waitMs);

    try {
      await Promise.all([
        this.#local.fresh(),
        ...Object.entries(repos).map(async ([repo, { path }]) => {
          await this.#turnsOf(repo, path).fresh();
          this.publish();
        }),
      ]);

      this.#doneAt = Date.now();
    } finally {
      clearTimeout(slow);
      this.#isSlow = false;
    }

    // NOTE: the ones that left the settings, or this would only grow.
    for (const repo of this.#repos.keys()) {
      if (repos[repo] === undefined) this.#repos.delete(repo);
    }

    const used = new Set(
      Object.entries(repos).map(([repo, { path }]) => `${repo}\n${path}`),
    );

    for (const [key, turns] of this.#repoTurns) {
      if (!used.has(key) && !turns.isRunning) this.#repoTurns.delete(key);
    }

    const config = this.#config ?? this.#readConfig();
    this.#settle(config);
    this.publish();

    return this.#input(config);
  }

  /**
   * The reads of a repo, never two at once: an action does not wait for those of the others.
   * @param repo - Its name.
   * @param path - Its checkout.
   * @returns Them. Each one keeps what it gives.
   */
  #turnsOf(repo: string, path: string): Turns<RepoData | RepoProblem> {
    const key = `${repo}\n${path}`;
    const known = this.#repoTurns.get(key);
    if (known !== undefined) return known;

    const turns = new Turns(async () => {
      const read = await this.#sources.repo(repo, path);
      this.#land(repo, path, read);

      return read;
    });

    this.#repoTurns.set(key, turns);

    return turns;
  }

  /**
   * Keeps what a repo gave.
   * @param repo - Its name.
   * @param path - Its checkout: what another one gave does not count.
   * @param read - What was read.
   */
  #land(repo: string, path: string, read: RepoData | RepoProblem): void {
    const before = this.#repos.get(repo);
    const good = before?.path === path ? before.good : null;
    this.#repos.set(
      repo,
      "problem" in read
        ? { path, good, problem: read, isKept: false }
        : {
            path,
            good: { data: read, at: Date.now() },
            problem: null,
            isKept: false,
          },
    );

    if (!("problem" in read)) this.#keep();
  }

  /** Reads what is on this computer. Throws ConfigError if the settings cannot be used. */
  async #readLocal(): Promise<void> {
    const config = this.#readConfig();
    const writes = this.#writes;
    const { checkouts, sessions, workspaces } = this.#sources;
    await Promise.all([
      (async () => {
        this.#worktrees = await checkouts(config.repos);
        this.#sessions = sessions();
        // NOTE: with its worktrees, or a new repo would show for a moment without them.
        // NOTE: and not over settings that were written since these were read.
        if (writes === this.#writes) this.#config = config;
        for (const [repo, { path, isKept }] of this.#repos) {
          if (isKept && config.repos[repo]?.path !== path) {
            this.#repos.delete(repo);
          }
        }

        this.#hasLocal = true;
        this.publish();
      })(),
      (async () => {
        const read = await workspaces();
        const now = Date.now();
        if (read.answered) {
          this.#workspaces = { list: read.workspaces, at: now };
        } else if (now - this.#workspaces.at > KEEP_WORKSPACES_MS) {
          this.#workspaces = { list: [], at: now };
        }
      })(),
    ]);

    this.#settle(this.#config ?? config);
    this.publish();
  }

  /**
   * Lets go of the topics being opened that already show.
   * @param config - The settings.
   */
  #settle(config: Config): void {
    const input = { ...this.#input(config), starting: new Set<string>() };
    this.starting.settle(buildBoard(input).cards);
  }

  /**
   * A topic as it is known now.
   * @param key - Its key, exactly.
   * @returns Its card; undefined if there is none.
   * @example reader.card("acme/widgets:list")?.section
   */
  card(key: string): Card | undefined {
    return this.last()?.cards.find((card) => card.key === key);
  }
}
