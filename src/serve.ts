/** @file `topics-board serve`: keeps the panel running until it is told to end. */
import { existsSync, fstatSync, ftruncateSync, realpathSync } from "node:fs";
import { sep } from "node:path";
import { pathOfRepo } from "./address.js";
import { ConfigError, readConfig } from "./config.js";
import { PackageError } from "./files.js";
import { LABEL } from "./launch-agent.js";
import { messages } from "./messages.js";
import { startPanel, type Panel } from "./server.js";

/** The signals that end it: of the system and of the keyboard. */
const SIGNALS = ["SIGTERM", "SIGINT"] as const;

/** The node or bun that runs this, and how often it is looked for. */
export interface RunningRuntime {
  file: string;
  checkMs: number;
}

/** The one of this process. The path is that of its version, whatever started it. */
const OWN_RUNTIME: RunningRuntime = { file: process.execPath, checkMs: 60_000 };

/** How long the log of the service may be when it starts, in bytes. */
const LOG_BYTES = 1_048_576;

/** The descriptor launchd opens for what goes wrong, which is also that of the rest. */
const LOG = 2;

/**
 * Empties the log if launchd started this and it is too long. In a terminal nothing is
 * touched: a file there is of the user.
 * @param env - Where launchd says which service it is.
 */
function trimLog(env: NodeJS.ProcessEnv): void {
  if (env.XPC_SERVICE_NAME !== LABEL) return;
  try {
    const log = fstatSync(LOG);
    if (log.isFile() && log.size > LOG_BYTES) ftruncateSync(LOG, 0);
  } catch {
    // NOTE: a long log is no reason not to start.
  }
}

/**
 * Waits for a signal to end. A second one ends the process at once.
 * @returns When it comes.
 */
async function signalled(): Promise<void> {
  return new Promise((resolve) => {
    for (const signal of SIGNALS) {
      process.once(signal, () => {
        for (const other of SIGNALS) {
          process.removeAllListeners(other);
          process.once(other, () => process.exit(1));
        }

        resolve();
      });
    }
  });
}

/**
 * Waits until the runtime is not there: an upgrade removed it, and the panel could not run
 * `issue-flow` with it any more.
 * @param runtime - It.
 * @returns What to tell, when it happens.
 */
async function removed(runtime: RunningRuntime): Promise<string> {
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      if (existsSync(runtime.file)) return;
      clearInterval(timer);
      resolve(messages.server.runtimeGone(runtime.file));
    }, runtime.checkMs);

    timer.unref();
  });
}

/**
 * Why the panel could not start.
 * @param error - What was thrown.
 * @param port - The port that was wanted.
 * @returns It, for the user.
 * @throws The error itself if nobody expects it.
 */
function textOf(error: unknown, port: number): string {
  if (error instanceof ConfigError || error instanceof PackageError) {
    return error.message;
  }

  const { syscall, code = "" } = error as NodeJS.ErrnoException;
  if (syscall !== "listen") throw error;
  const { portBusy, noListen } = messages.server;

  return code === "EADDRINUSE" ? portBusy(port) : noListen(port, code);
}

/**
 * The page of the repo this is started from.
 * @param env - Where the settings are.
 * @returns Its address in the panel; empty if it is started from somewhere else.
 */
function ownPath(env: NodeJS.ProcessEnv): string {
  try {
    const { names, repos } = readConfig(env);
    const here = realpathSync(process.cwd());
    const own = names.find((name) => {
      const path = repos[name]?.path;
      if (path === undefined || !existsSync(path)) return false;
      const root = realpathSync(path);

      return here === root || here.startsWith(root + sep);
    });

    return own === undefined ? "" : pathOfRepo(own, names);
  } catch {
    // NOTE: only a shorter address is lost.
    return "";
  }
}

/**
 * Runs the panel until a signal ends it, or its runtime is removed.
 * @param env - The environment.
 * @param port - The port, instead of the one of the settings.
 * @param version - Of this package.
 * @param runtime - What runs it.
 * @returns The exit code: 1 if it could not start or has to be started again, and says why.
 * @throws Error if it could not for a reason nobody expects.
 * @example process.exitCode = await serve(process.env, undefined, "0.1.0")
 */
export async function serve(
  env: NodeJS.ProcessEnv,
  port: number | undefined,
  version: string,
  runtime: RunningRuntime = OWN_RUNTIME,
): Promise<number> {
  trimLog(env);
  let panel: Panel;
  let wanted = port ?? 0;
  try {
    wanted = port ?? readConfig(env).port;
    panel = await startPanel({ env, port: wanted, version });
  } catch (error) {
    process.stderr.write(`${textOf(error, wanted)}\n`);

    return 1;
  }

  const ended = signalled();
  const url = `http://127.0.0.1:${panel.port}`;
  process.stdout.write(`${messages.server.listening(url + ownPath(env))}\n`);
  const problem = await Promise.race([ended, removed(runtime)]);
  if (problem) process.stderr.write(`${problem}\n`);
  await panel.stop();

  // NOTE: launchd starts it again only if it did not end well.
  return problem ? 1 : 0;
}
