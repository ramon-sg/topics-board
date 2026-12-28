/**
 * @file `topics-board service`: the panel starts with the session of the Mac, from a copy of
 * its own, with a LaunchAgent. Only what this command wrote is ever changed or removed.
 */
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  boardFile,
  ConfigError,
  homeOf,
  readConfig,
  updateConfig,
} from "./config.js";
import { PackageError } from "./files.js";
import { healthOf, isTaken } from "./health.js";
import { Installed } from "./installed.js";
import {
  chooseRuntime,
  escapeXml,
  EXIT_SECONDS,
  isVersioned,
  LABEL,
  pathIn,
  pathOf,
  plistOf,
  PROGRAMS,
  runtimesOf,
} from "./launch-agent.js";
import { Launchctl, ServiceError, type Loaded } from "./launchctl.js";
import { messages } from "./messages.js";
import type { Output } from "./output.js";
import { programsOf, type Programs } from "./programs.js";
import { LinkError, linkNow } from "./publish.js";
import { run } from "./run.js";

/** What can be done with the service. */
export type ServiceAction = "install" | "remove" | "status";

/** How long things are waited for, in milliseconds. */
export interface ServiceTimes {
  /** For the panel to answer once it is loaded. */
  healthMs: number;
  /** For the one that runs to end. */
  stopMs: number;
  /** Between two looks. */
  pollMs: number;
}

/** How much longer than launchd the end of a service is waited for. */
const SLACK_MS = 10_000;

/** What the command uses; what is left out is as usual. */
export interface ServiceCommand extends Output {
  env: NodeJS.ProcessEnv;
  /** The folder of the package to install. */
  source?: string;
  platform?: NodeJS.Platform;
  uid?: number;
  /** The node and bun to try, the best first. */
  runtimes?: string[];
  times?: ServiceTimes;
}

const SECOND_MS = 1000;

const TIMES: ServiceTimes = {
  healthMs: 30_000,
  // NOTE: launchd ends it by force before this.
  stopMs: EXIT_SECONDS * SECOND_MS + SLACK_MS,
  pollMs: 250,
};

/** This package: both `dist/` and `bundle/` are one folder below. */
const OWN_PACKAGE = fileURLToPath(new URL("..", import.meta.url));

/** Everyone may read the file of the LaunchAgent, which has no secret. */
const PLIST_MODE = 0o644;

/** How many lines of the log are shown when it does not start. */
const LOG_LINES = 8;

const GH_LIMITS = { timeoutMs: 20_000, maxBytes: 1_000_000 };

/** What launchd gives by itself, besides the `PATH`. */
const GIVEN = ["USER", "LOGNAME", "TMPDIR"];

const texts = messages.service;

/** The service of one user. */
class Service {
  readonly #command: ServiceCommand;

  readonly #times: ServiceTimes;

  readonly #home: string;

  readonly #plist: string;

  readonly #log: string;

  readonly #installed: Installed;

  readonly #launchctl: Launchctl;

  constructor(command: ServiceCommand) {
    const { env, uid = process.getuid?.() ?? 0, times = TIMES } = command;
    this.#command = command;
    this.#times = times;
    this.#home = homeOf(env);
    const library = join(this.#home, "Library");
    this.#plist = join(library, "LaunchAgents", `${LABEL}.plist`);
    this.#log = join(library, "Logs", "topics-board", "topics-board.log");
    this.#installed = new Installed(
      join(library, "Application Support", "topics-board"),
    );

    this.#launchctl = new Launchctl(programsOf(env), uid);
  }

  /**
   * Installs this version, or puts it in the place of the one there is, and waits for it.
   * @returns The exit code.
   * @throws Error for the user if it cannot, before anything changes if it can be known then.
   */
  async install(): Promise<number> {
    const { env, say, warn, source = OWN_PACKAGE } = this.#command;
    const loaded = await this.#own();
    const agentEnv = this.#envWith(pathIn(""));
    const { port } = readConfig(agentEnv);
    const { runtimes = runtimesOf(this.#home) } = this.#command;
    const runtime = await chooseRuntime(runtimes, this.#home);
    if (runtime === null) throw new ServiceError(texts.noRuntime);
    if (loaded === null) await this.#assertFree(port);

    const { path, missing, versioned } = pathOf(env);
    const version = this.#installed.add(source);
    await this.#unload(loaded);
    await this.#assertFree(port);
    this.#installed.use(version);
    const cli = this.#installed.cli();
    this.#write(plistOf({ runtime, cli, log: this.#log, path }));
    await updateConfig(agentEnv, { startAtLogin: true });

    const from = this.#logSize();
    await this.#launchctl.load(this.#plist);
    if (!(await this.#answers(port, version))) {
      const said = this.#logSince(from);
      throw new ServiceError(texts.notStarted(this.#log, said));
    }

    say(texts.installed(version, `http://127.0.0.1:${port}`));
    if (isVersioned(runtime)) versioned.unshift(runtime);
    if (versioned.length > 0) warn(texts.versioned(versioned));
    if (missing.length > 0) warn(texts.missing(missing));
    if (boardFile(env) !== boardFile(agentEnv)) {
      warn(texts.otherSettings(boardFile(agentEnv)));
    }

    say(texts.next);

    return 0;
  }

  /**
   * Ends it and removes what `install` wrote. The log and the link stay.
   * @returns The exit code.
   * @throws Error for the user if it cannot.
   */
  async remove(): Promise<number> {
    const { say } = this.#command;
    const loaded = await this.#own();
    const wasThere =
      loaded !== null ||
      this.#read() !== null ||
      this.#installed.version() !== null;

    await this.#unload(loaded);
    rmSync(this.#plist, { force: true });
    this.#installed.removeAll();
    // NOTE: said before the settings, which may fail and do not undo it.
    say(wasThere ? texts.removed : texts.notInstalled);
    if (wasThere) say(texts.linkStays);
    const agentEnv = this.#envWith(pathIn(""));
    if (wasThere || readConfig(agentEnv).startAtLogin) {
      await updateConfig(agentEnv, { startAtLogin: false });
    }

    return 0;
  }

  /**
   * Tells how it goes, as seen with the environment launchd gives it.
   * @returns The exit code: 1 if it is not installed or does not answer.
   * @throws Error for the user if launchd or the settings do not say.
   */
  async status(): Promise<number> {
    const { say } = this.#command;
    const loaded = await this.#own();
    const plist = this.#read();
    const version = this.#installed.version();
    if (plist === null || version === null) {
      say(texts.notInstalled);

      return 1;
    }

    const env = this.#envWith(pathIn(plist));
    const programs = programsOf(env);
    const { port } = readConfig(env);
    const answering = await healthOf(port);
    say(texts.version(version));
    say(loaded?.isRunning ? texts.running : texts.stopped);
    if (loaded?.lastExit) say(texts.lastExit(loaded.lastExit));
    say(texts.port(port, answering));
    say(await this.#linkText(port, programs));
    say(texts.log(this.#log));
    for (const name of PROGRAMS) say(texts.program(name, programs.find(name)));
    await this.#sayGh(programs);

    return loaded?.isRunning && answering !== null ? 0 : 1;
  }

  /**
   * What there is, if it is of this command.
   * @returns How it goes for launchd; null if it is not loaded.
   * @throws ServiceError if someone else put a file or a service with that name.
   */
  async #own(): Promise<Loaded | null> {
    const text = this.#read();
    if (text !== null && !text.includes(escapeXml(this.#installed.cli()))) {
      throw new ServiceError(texts.notOurs(this.#plist));
    }

    const loaded = await this.#launchctl.look();
    if (loaded !== null && loaded.plist !== this.#plist) {
      throw new ServiceError(texts.notOurs(loaded.plist ?? LABEL));
    }

    return loaded;
  }

  /**
   * The file of the LaunchAgent.
   * @returns Its text; null if there is none. A symlink is of someone else.
   * @throws Error if it cannot be read.
   */
  #read(): string | null {
    try {
      return lstatSync(this.#plist).isFile()
        ? readFileSync(this.#plist, "utf8")
        : "";
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  /**
   * Writes the file of the LaunchAgent whole, and the folder of the log.
   * @param text - It.
   */
  #write(text: string): void {
    mkdirSync(dirname(this.#log), { recursive: true });
    mkdirSync(dirname(this.#plist), { recursive: true });
    const temporary = `${this.#plist}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, text, { flag: "wx" });
      chmodSync(temporary, PLIST_MODE);
      renameSync(temporary, this.#plist);
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  /**
   * Ends it, if it is loaded, and waits for it.
   * @param loaded - How it goes.
   */
  async #unload(loaded: Loaded | null): Promise<void> {
    if (loaded === null) return;
    const { stopMs, pollMs } = this.#times;
    await this.#launchctl.unload(stopMs, pollMs);
  }

  /**
   * Checks that nothing else listens where the panel will.
   * @param port - Where.
   * @throws ServiceError if something does.
   */
  async #assertFree(port: number): Promise<void> {
    if (await isTaken(port)) throw new ServiceError(texts.portBusy(port));
  }

  /**
   * The environment launchd gives to the panel.
   * @param path - The `PATH` of the file.
   * @returns It: nothing else of this shell.
   */
  #envWith(path: string): NodeJS.ProcessEnv {
    const { env } = this.#command;
    const given = GIVEN.filter((name) => env[name] !== undefined);

    return {
      HOME: this.#home,
      ...Object.fromEntries(given.map((name) => [name, env[name]])),
      PATH: path,
    };
  }

  /**
   * Waits until the panel that launchd runs answers with a version.
   * @param port - Where.
   * @param version - The one wanted.
   * @returns False if it takes too long.
   */
  async #answers(port: number, version: string): Promise<boolean> {
    const { healthMs, pollMs } = this.#times;
    const until = Date.now() + healthMs;
    /* oxlint-disable eslint/no-await-in-loop -- each look waits for the one before */
    while (Date.now() < until) {
      if ((await healthOf(port)) === version) {
        const loaded = await this.#launchctl.look();
        if (loaded?.isRunning) return true;
      }

      await sleep(pollMs);
    }
    /* oxlint-enable eslint/no-await-in-loop */

    return false;
  }

  /**
   * How long the log is.
   * @returns It, in bytes; 0 if there is none.
   */
  #logSize(): number {
    return statSync(this.#log, { throwIfNoEntry: false })?.size ?? 0;
  }

  /**
   * The last lines of what was written in the log.
   * @param from - From which byte on.
   * @returns Them; empty if there is nothing.
   */
  #logSince(from: number): string {
    if (this.#logSize() === 0) return "";
    const all = readFileSync(this.#log);
    const text = all.subarray(all.length < from ? 0 : from).toString("utf8");

    return text.trim().split("\n").slice(-LOG_LINES).join("\n");
  }

  /**
   * Where the panel is published.
   * @param port - The one of the panel.
   * @param programs - How to find tailscale.
   * @returns It, for the user.
   */
  async #linkText(port: number, programs: Programs): Promise<string> {
    try {
      return texts.link(await linkNow(port, programs));
    } catch (error) {
      if (!(error instanceof LinkError)) throw error;

      return texts.noLink(error.message);
    }
  }

  /**
   * Tells whether gh has a session there. What gh writes is never shown: it may have a token.
   * @param programs - How to find it.
   */
  async #sayGh(programs: Programs): Promise<void> {
    const { say, warn } = this.#command;
    const file = programs.find("gh");
    if (file === null) return;
    const { code } = await run(file, ["auth", "status"], {
      cwd: "/",
      env: programs.env,
      ...GH_LIMITS,
    });

    if (code === 0) say(texts.ghReady);
    else warn(texts.ghNotReady);
  }
}

/**
 * Runs `topics-board service`.
 * @param action - What to do.
 * @param command - What to use.
 * @returns The exit code: 1 if it could not, and says why.
 * @throws Error if it could not for a reason nobody expects.
 * @example await service("status", { env: process.env, ...TERMINAL })
 */
export async function service(
  action: ServiceAction,
  command: ServiceCommand,
): Promise<number> {
  const { warn, platform = process.platform } = command;
  if (platform !== "darwin") {
    warn(texts.onlyMac);

    return 1;
  }

  try {
    return await new Service(command)[action]();
  } catch (error) {
    const isForUser =
      error instanceof ServiceError ||
      error instanceof ConfigError ||
      error instanceof PackageError;

    if (!isForUser) throw error;
    warn(error.message);

    return 1;
  }
}
