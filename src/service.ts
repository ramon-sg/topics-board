/**
 * @file `topics-board on`, `off` and `status`: the panel in the background, from a copy of its
 * own, with a file for launchd that is not in `LaunchAgents`: so it runs until it is turned off
 * or the session ends, and never starts by itself. Only what this command wrote is ever changed
 * or removed.
 */
import { randomUUID } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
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
import { boardFile, homeOf, readConfig } from "./config.js";
import { healthOf, isHeldBy, isTaken } from "./health.js";
import { Installed, versionIn, type Copy, type Placed } from "./installed.js";
import {
  chooseClaude,
  chooseRuntime,
  claudeIn,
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
import { tryLock } from "./lock.js";
import { messages } from "./messages.js";
import { pageHere } from "./opened-from.js";
import type { Output } from "./output.js";
import { programsOf, type Programs } from "./programs.js";
import { clearOldPorts } from "./old-ports.js";
import { LinkError, linkNow } from "./publish.js";
import { run } from "./run.js";
import { textOf } from "./service-error.js";
import { CLAUDE_VARIABLE, claudeFolder } from "./sessions.js";
import { uncut } from "./signals.js";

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

const MINUTE_MS = 60_000;

const TIMES: ServiceTimes = {
  healthMs: 45_000,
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

/** What there was before an installation. */
interface Before {
  loaded: Loaded | null;
  plist: string | null;
  version: string | null;
}

/** What is installed. */
interface Next {
  copy: Copy;
  plist: string;
  port: number;
}

/** The service of one user. */
class Service {
  readonly #command: ServiceCommand;

  readonly #times: ServiceTimes;

  readonly #home: string;

  readonly #plist: string;

  /** Where it was until 0.2.0, which started it with the session. */
  readonly #oldPlist: string;

  readonly #log: string;

  /** What to exit with if a signal came while the versions changed. */
  signalCode: number | null = null;

  readonly #root: string;

  readonly #programs: Programs;

  readonly #installed: Installed;

  readonly #launchctl: Launchctl;

  constructor(command: ServiceCommand) {
    const { env, uid = process.getuid?.() ?? 0, times = TIMES } = command;
    this.#command = command;
    this.#times = times;
    this.#home = homeOf(env);
    const library = join(this.#home, "Library");
    this.#oldPlist = join(library, "LaunchAgents", `${LABEL}.plist`);
    this.#log = join(library, "Logs", "topics-board", "topics-board.log");
    this.#root = join(library, "Application Support", "topics-board");
    this.#plist = `${this.#root}.plist`;
    this.#installed = new Installed(this.#root);
    this.#programs = programsOf(env);
    this.#launchctl = new Launchctl(this.#programs, uid);
  }

  /**
   * Installs this version, or puts it in the place of the one there is, and waits for it.
   * @returns The exit code.
   * @throws Error for the user if it cannot. The one that ran is then running again.
   */
  async install(): Promise<number> {
    return this.#alone(async () => this.#install());
  }

  /**
   * Ends it and removes what `install` wrote. The log and the link stay.
   * @returns The exit code.
   * @throws Error for the user if it cannot.
   */
  async remove(): Promise<number> {
    return this.#alone(async () => this.#remove());
  }

  /**
   * Runs something while no other run installs nor removes.
   * @param body - What.
   * @returns What it gives.
   * @throws ServiceError if there is another.
   */
  async #alone(body: () => Promise<number>): Promise<number> {
    const folder = dirname(this.#root);
    mkdirSync(folder, { recursive: true });
    // NOTE: tryLock would take a folder that cannot be written for a lock that is held.
    accessSync(folder, constants.W_OK);
    const lock = `${this.#root}.lock`;
    if (!tryLock(lock)) throw new ServiceError(texts.busy(lock));
    try {
      return await body();
    } finally {
      rmSync(lock, { recursive: true, force: true });
    }
  }

  /**
   * Installs. All that can be known to fail is checked before the one that runs is touched.
   * @returns The exit code.
   * @throws Error for the user if it cannot.
   */
  async #install(): Promise<number> {
    const { env, say, warn, source = OWN_PACKAGE } = this.#command;
    const loaded = await this.#own();
    this.#leaveLogin();
    const agentEnv = this.#envWith("");
    const { port } = readConfig(agentEnv);
    const stranger = this.#installed.stranger(versionIn(source) ?? "");
    if (stranger !== null) throw new ServiceError(texts.notOurs(stranger));
    const { runtimes = runtimesOf(this.#home) } = this.#command;
    const runtime = await chooseRuntime(runtimes, this.#home);
    if (runtime === null) throw new ServiceError(texts.noRuntime);
    await this.#assertFree(port, loaded);

    const { path, missing, versioned } = pathOf(env);
    const cli = this.#installed.cli();
    const claude = chooseClaude(env, (folder) => {
      warn(texts.badClaude(folder));
    });

    const plist = plistOf({ runtime, cli, log: this.#log, path, claude });
    const before: Before = {
      loaded,
      plist: this.#read(),
      version: this.#installed.version(),
    };

    const written = this.#installed.written();
    const isEdited =
      before.plist !== null && written !== null && before.plist !== written;

    const copy = this.#installed.stage(source, plist);
    await uncut(
      async () => this.#replace({ copy, plist, port }, before),
      (code) => {
        this.signalCode = code;
        say(texts.finishing);
      },
    );

    say(texts.installed(copy.version, port, await pageHere(agentEnv)));
    if (isEdited) warn(texts.edited(this.#plist));
    if (isVersioned(runtime)) versioned.unshift(runtime);
    if (versioned.length > 0) warn(texts.versioned(versioned));
    if (missing.length > 0) warn(texts.missing(missing));
    if (boardFile(env) !== boardFile(agentEnv)) {
      warn(texts.otherSettings(boardFile(agentEnv)));
    }

    await clearOldPorts(port, programsOf(this.#envWith(plist)), say);
    say(texts.next);

    return 0;
  }

  /**
   * Ends the one that runs and starts the new one.
   * @param next - The new one.
   * @param before - What there was.
   * @throws ServiceError if the new one does not answer, after going back to what there was.
   */
  async #replace(next: Next, before: Before): Promise<void> {
    const { copy, plist, port } = next;
    let placed: Placed | null = null;
    let isLoaded = false;
    try {
      await this.#unload(before.loaded);
      await this.#assertFree(port, null);
      placed = this.#installed.place(copy);
      this.#write(plist);
      const from = this.#logSize();
      isLoaded = true;
      await this.#launchctl.load(this.#plist);
      if (!(await this.#answers(port, copy.version))) {
        const said = this.#logSince(from);
        throw new ServiceError(texts.notStarted(this.#log, said));
      }
    } catch (error) {
      this.#command.say(texts.restoring);
      const end = await this.#restore(next, before, { placed, isLoaded });
      const text = textOf(error);
      if (text === null) throw error;
      throw new ServiceError(`${text}\n${end}`);
    }

    try {
      placed.keep();
    } catch {
      // NOTE: it works; what could not be removed is, the next time.
    }
  }

  /**
   * Goes back to what there was before an installation that failed.
   * @param next - The new one.
   * @param before - What there was.
   * @param done - How far it got.
   * @param done.placed - The new version, if it was put in use.
   * @param done.isLoaded - Whether launchd may have the new one.
   * @returns How it ended, for the user.
   */
  async #restore(
    next: Next,
    before: Before,
    done: { placed: Placed | null; isLoaded: boolean },
  ): Promise<string> {
    const { loaded, plist, version } = before;
    try {
      if (done.isLoaded) await this.#unload(await this.#launchctl.look());
      if (done.placed === null) this.#installed.discard(next.copy);
      else done.placed.undo();
      if (plist === null) rmSync(this.#plist, { force: true });
      else if (plist !== this.#read()) this.#write(plist);
      if (loaded !== null && (await this.#launchctl.look()) === null) {
        await this.#launchctl.load(this.#plist);
      }

      if (loaded === null) {
        return plist === null ? texts.nothingLeft : texts.asBefore;
      }

      return version !== null && (await this.#answers(next.port, version))
        ? texts.restored(version)
        : texts.notRestored(this.#log);
    } catch {
      return texts.notRestored(this.#log);
    }
  }

  /** Takes the file of 0.2.0 out of where macOS starts it. One that runs goes on. */
  #leaveLogin(): void {
    if (this.#read(this.#oldPlist) !== null) {
      renameSync(this.#oldPlist, this.#plist);
    }
  }

  /**
   * Removes what `install` wrote.
   * @returns The exit code.
   * @throws Error for the user if it cannot.
   */
  async #remove(): Promise<number> {
    const { say } = this.#command;
    const loaded = await this.#own();
    this.#leaveLogin();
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
    else if (await healthOf(readConfig(this.#envWith("")).port)) {
      say(texts.inTerminal);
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
    const old = this.#read(this.#oldPlist);
    const plist = this.#read() ?? old;
    const version = this.#installed.version();
    if (plist === null || version === null) {
      say(texts.notInstalled);

      return 1;
    }

    const env = this.#envWith(plist);
    const programs = programsOf(env);
    const { port } = readConfig(env);
    const answering = await healthOf(port);
    say(texts.version(version));
    say(loaded?.isRunning ? texts.running : texts.stopped);
    if (loaded?.lastExit) say(texts.lastExit(loaded.lastExit));
    say(texts.port(port, answering));
    say(await this.#linkText(port, programs));
    if (old !== null) say(texts.atLogin);
    say(texts.log(this.#log));
    say(texts.claude(claudeFolder(env)));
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
    for (const file of [this.#plist, this.#oldPlist]) {
      const text = this.#read(file);
      if (text !== null && !text.includes(escapeXml(this.#installed.cli()))) {
        throw new ServiceError(texts.notOurs(file));
      }
    }

    const loaded = await this.#launchctl.look();
    const own = [this.#plist, this.#oldPlist];
    if (loaded !== null && !own.includes(loaded.plist ?? "")) {
      throw new ServiceError(texts.notOurs(loaded.plist ?? LABEL));
    }

    return loaded;
  }

  /**
   * The file for launchd.
   * @param file - Which one.
   * @returns Its text; null if there is none. A symlink is of someone else.
   * @throws Error if it cannot be read.
   */
  #read(file = this.#plist): string | null {
    try {
      return lstatSync(file).isFile() ? readFileSync(file, "utf8") : "";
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
    this.#command.say(texts.stopping(Math.ceil(stopMs / MINUTE_MS)));
    await this.#launchctl.unload(stopMs, pollMs);
  }

  /**
   * Checks that nothing else listens where the panel will.
   * @param port - Where.
   * @param loaded - The service, which may be who listens there now.
   * @throws ServiceError if something else does.
   */
  async #assertFree(port: number, loaded: Loaded | null): Promise<void> {
    if (!(await isTaken(port))) return;
    const pid = loaded?.pid ?? null;
    if (pid !== null && (await isHeldBy(pid, port, this.#programs))) return;
    throw new ServiceError(texts.portBusy(port));
  }

  /**
   * The environment launchd gives to the panel.
   * @param plist - The file of the LaunchAgent; empty for what launchd gives by itself.
   * @returns It: nothing else of this shell.
   */
  #envWith(plist: string): NodeJS.ProcessEnv {
    const { env } = this.#command;
    const given = GIVEN.filter((name) => env[name] !== undefined);
    const claude = claudeIn(plist);

    return {
      HOME: this.#home,
      ...Object.fromEntries(given.map((name) => [name, env[name]])),
      ...(claude !== null && { [CLAUDE_VARIABLE]: claude }),
      PATH: pathIn(plist),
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
    this.#command.say(texts.waiting(Math.ceil(healthMs / SECOND_MS)));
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

  const one = new Service(command);
  try {
    const code = await one[action]();

    return one.signalCode ?? code;
  } catch (error) {
    const text = textOf(error);
    if (text === null) throw error;
    warn(text);

    return one.signalCode ?? 1;
  }
}
