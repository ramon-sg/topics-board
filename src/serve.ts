/** @file `topics-board serve`: keeps the panel running until it is told to end. */
import { ConfigError, readConfig } from "./config.js";
import { messages } from "./messages.js";
import { startPanel, type Panel } from "./server.js";

/** The signals that end it: of the system and of the keyboard. */
const SIGNALS = ["SIGTERM", "SIGINT"] as const;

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
 * Runs the panel until a signal ends it.
 * @param env - The environment.
 * @param port - The port, instead of the one of the settings.
 * @param version - Of this package.
 * @returns The exit code: 1 if it could not listen or read the settings.
 * @example process.exitCode = await serve(process.env, undefined, "0.1.0")
 */
export async function serve(
  env: NodeJS.ProcessEnv,
  port: number | undefined,
  version: string,
): Promise<number> {
  let panel: Panel;
  let wanted = port ?? 0;
  try {
    wanted = port ?? readConfig(env).port;
    panel = await startPanel({ env, port: wanted, version });
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (!(error instanceof ConfigError) && code === undefined) throw error;
    const { portBusy, noListen } = messages.server;
    let text = noListen(wanted, code ?? "");
    if (error instanceof ConfigError) text = error.message;
    else if (code === "EADDRINUSE") text = portBusy(wanted);
    process.stderr.write(`${text}\n`);

    return 1;
  }

  const ended = signalled();
  const url = `http://127.0.0.1:${panel.port}`;
  process.stdout.write(`${messages.server.listening(url)}\n`);
  await ended;
  await panel.stop();

  return 0;
}
