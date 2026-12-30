/**
 * @file What the window shows: the panel or the app's own page. It only decides; the window,
 * the watcher and the clock are given. Every page has a way out: it waits for something that
 * ends in time, the watcher tries again, or it has a button.
 */
import { pathOfRepo, repoAt } from "../src/address.js";
import { isOffline, isOwnUrl, OFFLINE_HOST, SCHEME } from "./links.js";
import type { Trouble } from "./offline.js";
import type { startService } from "./service.js";
import type { Waiting } from "./watch.js";

/** What starting the service gave. */
export type Launched = Awaited<ReturnType<typeof startService>>;

/** What it decides with. */
export interface StageTools {
  /** Loads an address in the window, instead of any that was on its way. */
  load: (url: string) => void;
  /** Writes how many topics wait in the Dock. */
  badge: (count: number) => void;
  /** Looks for the panel from the start, after a while. It goes on until it is found. */
  look: (ms: number) => void;
  /** Starts the service, and then tells `launched`. */
  launch: () => void;
  /** Runs something later; what it gives cancels it. */
  after: (ms: number, run: () => void) => () => void;
  now: () => number;
}

/** What the window has or is going to. */
type Shown =
  { kind: "panel"; port: number } | { kind: "own"; trouble: Trouble };

/** How long the panel is waited for after starting it. */
const START_MS = 25_000;

/** How long a page of the panel may take to open. */
const LOAD_MS = 15_000;

/** The pause after a page that failed: twice as long each time, up to the longest. */
const FIRST_PAUSE_MS = 1000;
const LONGEST_PAUSE_MS = 60_000;

/** How long a page has to last for the next failure to count as the first one. */
const STEADY_MS = 60_000;

/** Does nothing, where there is nothing to cancel. */
const nothing = (): void => {};

/** Decides what the window shows. */
export class Stage {
  readonly #tools: StageTools;

  #shown: Shown = { kind: "own", trouble: { why: "down" } };

  /** Whether anything was loaded yet. */
  #hasBegun = false;

  /** Where the panel answers; null while it does not, or its page was lost. */
  #port: number | null = null;

  /** The last port it answered in, whose addresses are its own. */
  #lastPort = 0;

  /** When what is shown opened; null while it is on its way. */
  #openedAt: number | null = null;

  #failures = 0;

  /** How many topics wait in each repo. */
  #waiting: readonly Waiting[] = [];

  /** The repo the panel was last opened from; null until it is told. */
  #current: string | null = null;

  /** The address of the page of the panel. */
  #path = "/";

  /** Cancels what happens if what is shown does not go on. */
  #cancel = nothing;

  /**
   * Prepares it. The window stays empty until something is told.
   * @param tools - What it decides with.
   */
  constructor(tools: StageTools) {
    this.#tools = tools;
  }

  /**
   * What the app's own page tells.
   * @returns It; also if the window goes to the panel, since the page may still ask.
   */
  get trouble(): Trouble {
    return this.#shown.kind === "own" ? this.#shown.trouble : { why: "down" };
  }

  /**
   * Whether an address is of the panel.
   * @param url - It.
   * @returns False before it answers for the first time.
   */
  isOwn(url: string): boolean {
    return isOwnUrl(url, this.#lastPort);
  }

  /**
   * The panel answers.
   * @param port - Where.
   */
  up(port: number): void {
    this.#port = port;
    this.#lastPort = port;
    if (this.#shown.kind === "panel" && this.#shown.port === port) return;
    this.#openPanel(port);
  }

  /**
   * The panel does not answer. What was told of a try to start it stays.
   * @param trouble - Why.
   */
  down(trouble: Trouble): void {
    this.#port = null;
    this.waiting([], null);
    const told = this.#shown.kind === "own" ? this.#shown.trouble.why : null;
    const isOfStart =
      told === "starting" || told === "no-service" || told === "failed";

    if (trouble.why !== "down" || !isOfStart) this.#tell(trouble);
  }

  /**
   * Topics wait for the person. The Dock tells those of the repo that is seen.
   * @param all - How many, in each repo.
   * @param current - The repo the panel was last opened from. When it changes, the window goes
   *   there: it is how the person says which one they want.
   */
  waiting(all: readonly Waiting[], current: string | null): void {
    this.#waiting = all;
    const names = all.map(({ repo }) => repo);
    const seen = repoAt(this.#path, names);
    this.#tools.badge(all.find(({ repo }) => repo === seen)?.count ?? 0);
    const before = this.#current;
    if (current === null || current === before) return;
    this.#current = current;
    const { kind } = this.#shown;
    if (before === null || current === seen || kind !== "panel") return;
    if (this.#port !== null) {
      this.#openPanel(this.#port, pathOfRepo(current, names));
    }
  }

  /** The button was pressed. If the panel answers it is only loaded, again if it was on its way. */
  start(): void {
    if (this.#port !== null) {
      this.#openPanel(this.#port);

      return;
    }

    const isStarting =
      this.#shown.kind === "own" && this.#shown.trouble.why === "starting";

    if (isStarting) return;
    this.#tell({ why: "starting" });
    this.#cancel = this.#tools.after(START_MS, () => {
      this.#tell({ why: "failed" });
    });

    this.#tools.launch();
    this.#tools.look(0);
  }

  /**
   * The service was asked to start.
   * @param result - What came of it. It is old if the window went on to something else.
   */
  launched(result: Launched): void {
    const { kind } = this.#shown;
    if (result === "starting" || kind === "panel") return;
    if (this.trouble.why === "starting") this.#tell({ why: result });
  }

  /**
   * The window opened a page.
   * @param url - Its address.
   */
  navigated(url: string): void {
    if (!this.#isShown(url)) return;
    this.#openedAt = this.#tools.now();
    if (this.#shown.kind !== "panel") return;
    this.#cancel();
    this.#path = new URL(url).pathname;
    this.waiting(this.#waiting, null);
  }

  /**
   * A page could not be opened.
   * @param url - Its address. One that is no longer wanted does not count.
   */
  failed(url: string): void {
    if (this.#isShown(url)) this.crashed();
  }

  /** What the window had was lost. It comes back after a pause, longer each time. */
  crashed(): void {
    const { now, look, after } = this.#tools;
    const lastedMs = this.#openedAt === null ? 0 : now() - this.#openedAt;
    if (lastedMs >= STEADY_MS) this.#failures = 0;
    const pause = Math.min(
      FIRST_PAUSE_MS * 2 ** this.#failures,
      LONGEST_PAUSE_MS,
    );

    this.#failures += 1;
    if (this.#shown.kind === "panel") {
      this.#port = null;
      this.#tell({ why: "down" });
      look(pause);

      return;
    }

    const { trouble } = this.#shown;
    this.#openedAt = null;
    after(pause, () => {
      const isSame =
        this.#shown.kind === "own" && this.#shown.trouble === trouble;

      if (isSame && this.#openedAt === null) this.#loadOwn(trouble);
    });
  }

  /**
   * Whether an address is of what the window shows.
   * @param url - It.
   * @returns False if it is of something from before.
   */
  #isShown(url: string): boolean {
    return this.#shown.kind === "panel"
      ? isOwnUrl(url, this.#shown.port)
      : isOffline(url);
  }

  /**
   * Goes to the panel.
   * @param port - Where it is.
   * @param path - The page; by default, the one the panel chooses.
   */
  #openPanel(port: number, path = "/"): void {
    this.#cancel();
    this.#hasBegun = true;
    this.#shown = { kind: "panel", port };
    this.#openedAt = null;
    this.#tools.load(`http://127.0.0.1:${port}${path}`);
    this.#cancel = this.#tools.after(LOAD_MS, () => this.crashed());
  }

  /**
   * Shows the app's own page.
   * @param trouble - What it tells. The same again changes nothing.
   */
  #tell(trouble: Trouble): void {
    const isSame =
      this.#hasBegun &&
      this.#shown.kind === "own" &&
      JSON.stringify(this.#shown.trouble) === JSON.stringify(trouble);

    if (isSame) return;
    this.#cancel();
    this.#cancel = nothing;
    this.#hasBegun = true;
    this.#shown = { kind: "own", trouble };
    this.#openedAt = null;
    this.#loadOwn(trouble);
  }

  /**
   * Loads the app's own page.
   * @param trouble - What it tells.
   */
  #loadOwn(trouble: Trouble): void {
    this.#tools.load(`${SCHEME}://${OFFLINE_HOST}/?why=${trouble.why}`);
  }
}
