/** @file Loads and unloads the LaunchAgent, and asks launchd how it goes. */
import { setTimeout as sleep } from "node:timers/promises";
import { LABEL } from "./launch-agent.js";
import { messages } from "./messages.js";
import type { Programs } from "./programs.js";
import { run, type Ran } from "./run.js";

/** launchd did not do it; the message is for the user. */
export class ServiceError extends Error {}

/** A service that launchd has loaded. */
export interface Loaded {
  /** The file it was loaded from; null if launchd does not say. */
  plist: string | null;
  isRunning: boolean;
  /** Its process; null if it does not run. */
  pid: number | null;
  /** How it ended the last time, as launchd says it; null if it never did. */
  lastExit: string | null;
}

const LIMITS = { timeoutMs: 20_000, maxBytes: 4_000_000 };

/** The code of `launchctl print` for a service it does not know. */
const UNKNOWN = 113;

/** Talks with launchd of one service, in the session of one user. */
export class Launchctl {
  readonly #programs: Programs;

  readonly #domain: string;

  constructor(programs: Programs, uid: number) {
    this.#programs = programs;
    this.#domain = `gui/${uid}`;
  }

  /**
   * How the service goes.
   * @returns It; null if it is not loaded.
   * @throws ServiceError if launchd does not say.
   * @example (await launchctl.look())?.isRunning
   */
  async look(): Promise<Loaded | null> {
    const ran = await this.#run("print", `${this.#domain}/${LABEL}`);
    if (ran.code === UNKNOWN) return null;
    if (ran.code !== 0) throw this.#failure(ran);

    /**
     * The value of a line. Those of the service itself have one tab.
     * @param name - Its name.
     * @returns It; null if there is no such line.
     */
    const value = (name: string): string | null =>
      new RegExp(String.raw`^\t${name} = (.+)$`, "mu").exec(ran.stdout)?.[1] ??
      null;

    const pid = Number(value("pid") ?? 0);
    const lastExit = value("last exit code");

    return {
      plist: value("path"),
      isRunning: value("state") === "running",
      pid: pid > 0 ? pid : null,
      lastExit: lastExit === "(never exited)" ? null : lastExit,
    };
  }

  /**
   * Loads the service, which starts it.
   * @param plist - Its file.
   * @throws ServiceError if launchd refuses.
   * @example await launchctl.load("/Users/ana/Library/LaunchAgents/x.plist")
   */
  async load(plist: string): Promise<void> {
    const ran = await this.#run("bootstrap", this.#domain, plist);
    if (ran.code !== 0) throw this.#failure(ran);
  }

  /**
   * Unloads the service and waits until it ends.
   * @param stopMs - How long.
   * @param pollMs - Between two looks.
   * @throws ServiceError if it is still there.
   * @example await launchctl.unload(60_000, 250)
   */
  async unload(stopMs: number, pollMs: number): Promise<void> {
    const until = Date.now() + stopMs;
    // NOTE: it may say that it is still ending, so only what is loaded after counts.
    const ran = await this.#run("bootout", `${this.#domain}/${LABEL}`);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each look waits for the one before
    while ((await this.look()) !== null) {
      if (Date.now() > until) throw this.#failure(ran);
      // oxlint-disable-next-line eslint/no-await-in-loop -- the same
      await sleep(pollMs);
    }
  }

  /**
   * Runs launchctl.
   * @param args - Its arguments.
   * @returns How it ended.
   * @throws ServiceError if it is not there.
   */
  async #run(...args: string[]): Promise<Ran> {
    const file = this.#programs.find("launchctl");
    if (file === null) throw new ServiceError(messages.service.noLaunchctl);

    return run(file, args, { cwd: "/", env: this.#programs.env, ...LIMITS });
  }

  /**
   * The error for something launchd did not do.
   * @param ran - How it ended.
   * @returns It, with what it said.
   */
  #failure(ran: Ran): ServiceError {
    const said = ran.stderr.split("\n").find((line) => line.trim() !== "");

    return new ServiceError(
      messages.service.launchd(said?.trim() ?? `código ${ran.code ?? "?"}`),
    );
  }
}
