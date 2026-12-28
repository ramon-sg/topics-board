/** @file Does what must not be cut in half, even if the user or the system wants to end. */
import { constants } from "node:os";

/** Those that ask to end: of the keyboard, of the system and of a terminal that closes. */
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** What a shell adds to a signal to make an exit code. */
const SIGNAL_CODE = 128;

/** Does nothing: a terminal that closed cannot be written to, which is no reason to end. */
function ignore(): void {
  // NOTE: there is nobody to tell.
}

/**
 * Does something to its end, whatever signal comes. The signals work as before after it.
 * @param body - What.
 * @param onSignal - Called with the first one, and the code to exit with after the end.
 * @returns When it ends.
 * @throws Error whatever `body` throws.
 * @example await uncut(async () => replace(), (code) => { process.exitCode = code; })
 */
export async function uncut(
  body: () => Promise<void>,
  onSignal: (code: number) => void,
): Promise<void> {
  let isHeld = false;

  /**
   * Keeps a signal for later.
   * @param signal - It.
   */
  const hold = (signal: NodeJS.Signals): void => {
    if (isHeld) return;
    isHeld = true;
    // NOTE: these stay, since what is told after the end goes there too.
    process.stdout.on("error", ignore);
    process.stderr.on("error", ignore);
    onSignal(SIGNAL_CODE + constants.signals[signal]);
  };

  for (const signal of SIGNALS) process.on(signal, hold);
  try {
    await body();
  } finally {
    for (const signal of SIGNALS) process.off(signal, hold);
  }
}
