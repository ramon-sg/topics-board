/** @file `topics-board serve`: keeps the panel running until it is told to end. */
import { existsSync, fstatSync, ftruncateSync } from "node:fs";
import { ConfigError, readConfig } from "./config.js";
import { PackageError } from "./files.js";
import { LABEL } from "./launch-agent.js";
import { healthOf } from "./health.js";
import { messages } from "./messages.js";
import { openedFrom } from "./opened-from.js";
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
 * Tells where the panel is, if what has the port is the panel: then there is nothing to start.
 * @param env - Where the settings are.
 * @param port - The port that was wanted.
 * @returns Whether it was.
 */
async function isOpenAlready(
  env: NodeJS.ProcessEnv,
  port: number,
): Promise<boolean> {
  // NOTE: launchd has to see that its own could not start, to try again later.
  if (env.XPC_SERVICE_NAME === LABEL) return false;
  if ((await healthOf(port)) === null) return false;
  await tellAddress(env, port, messages.server.alreadyOpen);

  return true;
}

/**
 * Tells the address of the panel: that of the repo it is opened from, if it is of one.
 * @param env - Where the settings are.
 * @param port - Where it listens.
 * @param textFor - What to say with the address.
 */
async function tellAddress(
  env: NodeJS.ProcessEnv,
  port: number,
  textFor: (url: string) => string,
): Promise<void> {
  const { path, isUnknown } = await openedFrom(env);
  if (isUnknown) process.stderr.write(`${messages.server.notAdded}\n`);
  process.stdout.write(`${textFor(`http://127.0.0.1:${port}${path}`)}\n`);
}

/**
 * Runs the panel until a signal ends it, or its runtime is removed.
 * @param env - The environment.
 * @param port - The port, instead of the one of the settings.
 * @param version - Of this package.
 * @param runtime - What runs it.
 * @returns The exit code: 0 also if the panel was already open, and says where; 1 if it could
 *   not start or has to be started again, and says why.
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
    const text = textOf(error, wanted);
    const { code } = error as NodeJS.ErrnoException;
    if (code === "EADDRINUSE" && (await isOpenAlready(env, wanted))) return 0;
    process.stderr.write(`${text}\n`);

    return 1;
  }

  const ended = signalled();
  await tellAddress(env, panel.port, messages.server.listening);
  const problem = await Promise.race([ended, removed(runtime)]);
  if (problem) process.stderr.write(`${problem}\n`);
  await panel.stop();

  // NOTE: launchd starts it again only if it did not end well.
  return problem ? 1 : 0;
}
