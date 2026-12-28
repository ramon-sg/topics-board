/**
 * @file Keeps the panel published while it runs, if the settings ask for it: Tailscale may
 * start later or lose it. Nothing waits for it, and what fails is told in the log only.
 */
import type { Config } from "./config.js";
import type { Programs } from "./programs.js";
import { publish, unpublish } from "./publish.js";

/** How long between tries, in milliseconds. */
export interface LinkTimes {
  /** Between two looks at the settings. */
  lookMs: number;
  /** After the first failure; each one more waits twice as long. */
  firstMs: number;
  /** The longest wait after a failure. */
  mostMs: number;
  /** How often it is checked that it is still published. */
  renewMs: number;
}

/** What it needs. */
export interface LinkTools {
  /** Reads the settings; it may throw. */
  config: () => Config;
  programs: Programs;
  log: (line: string) => void;
  /** Called when the address changes. */
  onChange: () => void;
}

const TIMES: LinkTimes = {
  lookMs: 5000,
  firstMs: 5000,
  mostMs: 300_000,
  renewMs: 300_000,
};

/** Publishes the panel and checks that it stays. There is one for the server. */
export class LinkKeeper {
  readonly #tools: LinkTools;

  readonly #times: LinkTimes;

  #link: string | null = null;

  #timer: NodeJS.Timeout | undefined;

  #isStopped = false;

  /** How many times in a row it failed. */
  #failures = 0;

  /** When to ask Tailscale again. */
  #nextAt = 0;

  #lastProblem = "";

  constructor(tools: LinkTools, times: LinkTimes = TIMES) {
    this.#tools = tools;
    this.#times = times;
  }

  /**
   * Where the panel is published.
   * @returns Its address; null if it is not, or is not known to be.
   * @example keeper.current() // "http://mac.tail1.ts.net:4780"
   */
  current(): string | null {
    return this.#link;
  }

  /**
   * Begins, in the background.
   * @param port - Where the panel listens. If the settings say another one, it was opened
   *   for a while beside the usual panel, and is not published.
   */
  start(port: number): void {
    void this.#round(port);
  }

  /** Ends, and leaves it published: the address has to survive a restart. */
  stop(): void {
    this.#isStopped = true;
    clearTimeout(this.#timer);
  }

  /**
   * Looks at the settings, does what they ask if it is time, and comes back later.
   * @param port - The one of the panel.
   */
  async #round(port: number): Promise<void> {
    const isOn = this.#isOn(port);
    if (isOn === false) {
      this.#failures = 0;
      this.#nextAt = 0;
      this.#show(null);
    } else if (isOn === true && Date.now() >= this.#nextAt) {
      await this.#publish(port);
    }

    if (this.#isStopped) return;
    this.#timer = setTimeout(() => void this.#round(port), this.#times.lookMs);
  }

  /**
   * Whether the settings ask to publish it.
   * @param port - The one of the panel.
   * @returns Null if they cannot be read now: then nothing changes.
   */
  #isOn(port: number): boolean | null {
    try {
      const config = this.#tools.config();

      return config.tailscale && config.port === port;
    } catch {
      return null;
    }
  }

  /**
   * Publishes it, or checks that it still is.
   * @param port - The one of the panel.
   */
  async #publish(port: number): Promise<void> {
    const { programs, log } = this.#tools;
    const { firstMs, mostMs, renewMs } = this.#times;
    try {
      const link = await publish(port, programs);
      this.#failures = 0;
      this.#nextAt = Date.now() + renewMs;
      this.#lastProblem = "";
      // NOTE: `link --off` may have looked just before it was published, and found nothing.
      if (this.#isOn(port) === false) await unpublish(port, programs);
      else this.#show(link);
    } catch (error) {
      this.#nextAt =
        Date.now() + Math.min(firstMs * 2 ** this.#failures, mostMs);
      this.#failures += 1;
      const problem = error instanceof Error ? error.message : String(error);
      if (problem !== this.#lastProblem) log(`link: ${problem}`);
      this.#lastProblem = problem;
      this.#show(null);
    }
  }

  /**
   * Keeps the address and tells if it is another.
   * @param link - It.
   */
  #show(link: string | null): void {
    if (this.#isStopped || link === this.#link) return;
    this.#link = link;
    this.#tools.onChange();
  }
}
