/**
 * @file Keeps the panel published while it runs, if the settings ask for it: Tailscale may
 * start later or lose it. Nothing waits for it, and what fails is told in the log only.
 */
import type { Config } from "./config.js";
import type { Programs } from "./programs.js";
import { linkNow, publish, unpublish } from "./publish.js";
import type { Scheme } from "./serve-status.js";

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
  /** Whether this run is not to be published, whatever the settings say. */
  isLocal?: boolean;
}

const TIMES: LinkTimes = {
  lookMs: 5000,
  firstMs: 5000,
  mostMs: 300_000,
  renewMs: 300_000,
};

/** How long until it is asked again how the panel is published. */
const RETRY_MS = 10_000;

/** Publishes the panel and checks that it stays. There is one for the server. */
export class LinkKeeper {
  readonly #tools: LinkTools;

  readonly #times: LinkTimes;

  #link: string | null = null;

  /** The last one that was known, also while Tailscale does not answer. */
  #scheme: Scheme | null = null;

  /** Whether `https` failed over `http`: it is not tried again, as each try cuts the page. */
  #isPlain = false;

  #askedAt = -Infinity;

  #asking: Promise<void> | null = null;

  #timer: NodeJS.Timeout | undefined;

  #isStopped = false;

  /** How many times in a row it failed. */
  #failures = 0;

  /** When to ask Tailscale again. */
  #nextAt = 0;

  #lastProblem = "";

  /** Whether it was published while it was being turned off, and has to be taken away. */
  #isLeft = false;

  constructor(tools: LinkTools, times: LinkTimes = TIMES) {
    this.#tools = tools;
    this.#times = times;
  }

  /**
   * Where the panel is published.
   * @returns Its address; null if it is not, or is not known to be.
   * @example keeper.current() // "https://mac.tail1.ts.net:4790"
   */
  current(): string | null {
    return this.#link;
  }

  /**
   * How the panel was last seen published, by itself or by the person.
   * @returns It; null if that is not known.
   * @example keeper.scheme() // "https"
   */
  scheme(): Scheme | null {
    return this.#scheme;
  }

  /**
   * Asks how the panel is published, unless it was just asked. It never throws.
   * @param port - The one of the panel.
   * @returns When it is known, or there is nothing to wait for.
   * @example await keeper.look(4790)
   */
  async look(port: number): Promise<void> {
    if (this.#asking !== null) return this.#asking;
    if (Date.now() - this.#askedAt < RETRY_MS) return undefined;
    this.#askedAt = Date.now();
    this.#asking = this.#ask(port);

    return this.#asking;
  }

  /**
   * Asks it. If Tailscale does not answer, what was known stays.
   * @param port - The one of the panel.
   */
  async #ask(port: number): Promise<void> {
    // NOTE: so it never ends before it is written down as going on, and stays there forever.
    await Promise.resolve();
    try {
      this.#know(await linkNow(port, this.#tools.programs));
    } catch {
      // NOTE: the rounds tell of it.
    } finally {
      this.#asking = null;
    }
  }

  /**
   * Keeps how it is published.
   * @param link - Its address; null if it is not published, which says nothing.
   */
  #know(link: string | null): void {
    if (link !== null) {
      this.#scheme = link.startsWith("https:") ? "https" : "http";
    }
  }

  /**
   * Begins, in the background.
   * @param port - Where the panel listens. If the settings say another one, it was opened
   *   for a while beside the usual panel, and is not published.
   */
  start(port: number): void {
    // NOTE: the run before this one may have left it published.
    this.#isLeft = this.#tools.isLocal === true && this.#isUsual(port);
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
    const isTime = Date.now() >= this.#nextAt;
    if (isOn === true) {
      this.#isLeft = false;
      if (isTime) await this.#try(async () => this.#publish(port));
    } else if (isOn === false) {
      this.#show(null);
      if (!this.#isLeft) this.#rest(0);
      else if (isTime) await this.#try(async () => this.#takeAway(port));
    }

    if (this.#isStopped) return;
    this.#timer = setTimeout(() => void this.#round(port), this.#times.lookMs);
  }

  /**
   * Whether it is the port of the settings: another one may be published by the person.
   * @param port - The one of the panel.
   * @returns False also if they cannot be read.
   */
  #isUsual(port: number): boolean {
    try {
      return this.#tools.config().port === port;
    } catch {
      return false;
    }
  }

  /**
   * Whether the settings ask to publish it.
   * @param port - The one of the panel.
   * @returns Null if they cannot be read now: then nothing changes.
   */
  #isOn(port: number): boolean | null {
    if (this.#tools.isLocal === true) return false;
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
    const link = await publish(port, this.#tools.programs, {
      maySecure: !this.#isPlain,
      onNotSecured: (reason) => {
        this.#isPlain = true;
        this.#tools.log(`link: ${reason}`);
      },
    });

    this.#know(link);
    // NOTE: `link --off` may have looked just before it was published, and found nothing.
    this.#isLeft = this.#isOn(port) === false;
    if (this.#isLeft) {
      await this.#takeAway(port);
    } else {
      this.#rest(this.#times.renewMs);
      this.#show(link);
    }
  }

  /**
   * Takes away what was published too late.
   * @param port - The one of the panel.
   */
  async #takeAway(port: number): Promise<void> {
    await unpublish(port, this.#tools.programs);
    this.#isLeft = false;
    this.#rest(0);
  }

  /**
   * Leaves Tailscale alone after something went well.
   * @param ms - How long.
   */
  #rest(ms: number): void {
    this.#failures = 0;
    this.#lastProblem = "";
    this.#nextAt = ms === 0 ? 0 : Date.now() + ms;
  }

  /**
   * Does something with Tailscale. If it fails, it is told and left for later.
   * @param act - What.
   */
  async #try(act: () => Promise<void>): Promise<void> {
    // NOTE: not having it is as usual, so it is not told; it may be installed later.
    if (this.#tools.programs.find("tailscale") === null) {
      this.#show(null);

      return;
    }

    const { firstMs, mostMs } = this.#times;
    try {
      await act();
    } catch (error) {
      this.#nextAt =
        Date.now() + Math.min(firstMs * 2 ** this.#failures, mostMs);
      this.#failures += 1;
      const problem = error instanceof Error ? error.message : String(error);
      if (problem !== this.#lastProblem) this.#tools.log(`link: ${problem}`);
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
