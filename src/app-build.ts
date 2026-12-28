/**
 * @file Makes the Mac app from the sources that travel in `bundle/app`. What it needs is
 * installed in a folder of its own at the exact versions, and with the checksums, of
 * build-lock.json; no script of a package runs.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { release } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  APP_ID,
  APP_NAME,
  installApp,
  removeApp,
  type AppTools,
  type BuildJob,
  type MacArch,
} from "./app-install.js";
import { isBefore } from "./issue-flow.js";
import { messages } from "./messages.js";
import { programsOf, type Programs } from "./programs.js";
import { run, type Ran } from "./run.js";

/** Where the sources are, both from `dist/` and from `bundle/`. */
const SOURCES = fileURLToPath(new URL("../bundle/app/", import.meta.url));

/** The letter of the page, for the app's own page. */
const LETTER = fileURLToPath(
  new URL("../bundle/web/gabarito.woff2", import.meta.url),
);

/** What makes the app; the rest of the sources goes inside it. */
const BUILDER = "build.mjs";
const LOCK = "build-lock.json";

const REGISTRY = "https://registry.npmjs.org/";

/** The first Node where the packages that make the app run. */
const OLDEST_NODE = "22.12.0";

const MAX_BYTES = 4_000_000;

const QUICK_MS = 20_000;

const PACKAGES_MS = 300_000;

/** Electron is large and the connection may be slow. */
const BUILD_MS = 1_800_000;

/** What would change where things are downloaded from, or how that is checked. */
const NOT_PASSED = /^(?:npm_|electron_|debug$)/iu;

const PROXY = /^https?_proxy$/iu;

/** The most that is shown of an error of another program. */
const MAX_REASON = 300;

/**
 * The environment of what makes the app.
 * @param env - The one of the panel.
 * @returns It, without what would change where things are downloaded from.
 * @example buildEnvironment(process.env)
 */
export function buildEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(([name]) => !NOT_PASSED.test(name));
  const hasProxy = kept.some(([name, value]) => PROXY.test(name) && !!value);

  return {
    ...Object.fromEntries(kept),
    ...(hasProxy && { ELECTRON_GET_USE_PROXY: "1" }),
  };
}

/**
 * Why a program failed, in a line.
 * @param ran - How it ended.
 * @returns It; empty if it did not say.
 */
function reasonOf(ran: Ran): string {
  if (ran.stopped === "timeout") return messages.app.slow;
  const lines = ran.stderr.split("\n").map((line) => line.trim());
  const line =
    lines.find((one) => /error/iu.test(one)) ?? lines.find(Boolean) ?? "";

  return line.slice(0, MAX_REASON);
}

/** Runs the programs that making the app takes. */
class Builder {
  readonly #programs: Programs;

  readonly #env: NodeJS.ProcessEnv;

  readonly #version: string;

  readonly #signal: AbortSignal;

  constructor(env: NodeJS.ProcessEnv, version: string, signal: AbortSignal) {
    this.#programs = programsOf(env);
    this.#env = buildEnvironment(this.#programs.env);
    this.#version = version;
    this.#signal = signal;
  }

  /**
   * The tools of this computer.
   * @returns Them.
   */
  tools(): AppTools {
    return {
      env: this.#programs.env,
      platform: process.platform,
      release: release(),
      arch: async () => this.#arch(),
      disk: (folder) => {
        const { bavail, bsize } = statfsSync(folder);

        return { id: statSync(folder).dev, free: bavail * bsize };
      },
      isOnline: async () => this.#isOnline(),
      programs: async () => {
        const { code, stdout } = await this.#run("/bin/ps", ["-axo", "comm="]);
        // NOTE: without the list an app that is open would be taken for closed.
        if (code !== 0) throw new Error(messages.app.noPrograms);

        return stdout.split("\n");
      },
      build: async (job) => this.#build(job),
      isSigned: async (app) => {
        const args = ["--verify", "--deep", "--strict", app];

        return (await this.#run("/usr/bin/codesign", args)).code === 0;
      },
      rename: renameSync,
      say: (line) => {
        process.stdout.write(`${line}\n`);
      },
    };
  }

  /**
   * Runs a program.
   * @param file - Its path.
   * @param args - Its arguments.
   * @param cwd - Where. By default, where no project can change what it does.
   * @param timeoutMs - For how long at most.
   * @returns How it ended.
   */
  async #run(
    file: string,
    args: string[],
    cwd = "/",
    timeoutMs = QUICK_MS,
  ): Promise<Ran> {
    return run(file, args, {
      cwd,
      env: this.#env,
      timeoutMs,
      maxBytes: MAX_BYTES,
      signal: this.#signal,
    });
  }

  /**
   * The processor of this Mac.
   * @returns It, also if this runs under Rosetta; null for any other.
   */
  async #arch(): Promise<MacArch | null> {
    if (process.arch === "arm64") return "arm64";
    if (process.arch !== "x64") return null;
    const args = ["-in", "sysctl.proc_translated"];
    const { stdout } = await this.#run("/usr/sbin/sysctl", args);

    return stdout.trim() === "1" ? "arm64" : "x64";
  }

  /**
   * Whether the packages can be reached.
   * @returns True also behind a proxy: there only the download itself can tell.
   */
  async #isOnline(): Promise<boolean> {
    if (this.#env.ELECTRON_GET_USE_PROXY !== undefined) return true;
    try {
      const signal = AbortSignal.timeout(QUICK_MS);
      await fetch(`${REGISTRY}-/ping`, { signal });

      return true;
    } catch {
      return false;
    }
  }

  /**
   * The Node that makes the app: this one, or the one of the computer under bun.
   * @param cwd - Where it will run: a shim chooses the version by the folder.
   * @returns Null if there is none, or it is older than what is needed.
   */
  async #node(cwd: string): Promise<string | null> {
    const { runtime, find } = this.#programs;
    const node = runtime.isBun ? find("node") : runtime.file;
    if (node === null) return null;
    const { code, stdout } = await this.#run(node, ["--version"], cwd);
    const version = stdout.trim().replace(/^v/u, "");

    return code === 0 && !isBefore(version, OLDEST_NODE) ? node : null;
  }

  /**
   * Makes the app.
   * @param job - Where and for which processor.
   * @returns Where it is, or what went wrong, for the user.
   */
  async #build(job: BuildJob): Promise<{ app: string } | { problem: string }> {
    const { folder, arch } = job;
    const text = messages.app;
    if (!existsSync(join(SOURCES, BUILDER))) {
      return { problem: text.incomplete };
    }

    const node = await this.#node(folder);
    const npm = this.#programs.find("npm");
    if (node === null || npm === null) {
      return { problem: text.noNode(OLDEST_NODE) };
    }

    // NOTE: npm is a script that looks for `node`, and has to find that same one.
    this.#env.PATH = [dirname(node), this.#env.PATH].join(delimiter);
    const source = join(folder, "source");
    this.#copySources(folder, source);

    process.stdout.write(`${text.packages}\n`);
    const installed = await this.#run(
      npm,
      [
        "ci",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        `--registry=${REGISTRY}`,
      ],
      folder,
      PACKAGES_MS,
    );

    if (this.#signal.aborted) return { problem: text.cancelled };
    if (installed.code !== 0) {
      return { problem: text.packagesFailed(reasonOf(installed)) };
    }

    process.stdout.write(`${text.electron}\n`);
    const given = {
      source,
      folder,
      name: APP_NAME,
      id: APP_ID,
      version: this.#version,
      arch,
    };

    const built = await this.#run(
      node,
      [join(folder, BUILDER), JSON.stringify(given)],
      folder,
      BUILD_MS,
    );

    if (this.#signal.aborted) return { problem: text.cancelled };
    if (built.code !== 0) return { problem: text.buildFailed(reasonOf(built)) };
    const last = built.stdout.trim().split("\n").at(-1) ?? "";

    return JSON.parse(last) as { app: string };
  }

  /**
   * Copies what the app is made of.
   * @param folder - Where it is made.
   * @param source - Where what goes inside it is.
   */
  #copySources(folder: string, source: string): void {
    mkdirSync(source);
    copyFileSync(join(SOURCES, BUILDER), join(folder, BUILDER));
    copyFileSync(join(SOURCES, LOCK), join(folder, "package-lock.json"));
    const lock = JSON.parse(readFileSync(join(SOURCES, LOCK), "utf8")) as {
      packages: Record<string, object>;
    };

    const own = JSON.stringify({ ...lock.packages[""], private: true });
    writeFileSync(join(folder, "package.json"), own);
    writeFileSync(join(folder, ".npmrc"), `registry=${REGISTRY}\n`);
    for (const name of readdirSync(SOURCES)) {
      if (name === BUILDER || name === LOCK) continue;
      copyFileSync(join(SOURCES, name), join(source, name));
    }

    if (existsSync(LETTER)) {
      copyFileSync(LETTER, join(source, "gabarito.woff2"));
    }
  }
}

/**
 * Installs or removes the Mac app. Ctrl-C stops it and leaves nothing behind.
 * @param action - What to do.
 * @param env - The environment.
 * @param version - Of this package.
 * @returns The exit code.
 * @example process.exitCode = await manageApp("install", process.env, "0.1.0")
 */
export async function manageApp(
  action: "install" | "remove",
  env: NodeJS.ProcessEnv,
  version: string,
): Promise<number> {
  const stop = new AbortController();

  /** Stops what runs; what is left is cleaned as after any failure. */
  const abort = (): void => {
    stop.abort();
  };

  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  const tools = new Builder(env, version, stop.signal).tools();

  return action === "install" ? installApp(tools) : removeApp(tools);
}
