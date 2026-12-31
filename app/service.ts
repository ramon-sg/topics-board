/** @file Starts the panel again, if `topics-board on` left it in this Mac. */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** Its name, for launchd. */
const LABEL = "com.ramon-sg.topics-board";

/** How long launchd is waited for. */
const LIMIT_MS = 10_000;

/** Whose service it is and what talks with launchd. */
export interface ServiceOptions {
  home: string;
  uid: number;
  /** The path of `launchctl`. */
  launchctl?: string;
}

/**
 * Runs launchctl.
 * @param launchctl - Its path.
 * @param args - The arguments.
 * @returns Whether it went well.
 */
async function tell(launchctl: string, ...args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(launchctl, args, { timeout: LIMIT_MS }, (error) =>
      resolve(error === null),
    );
  });
}

/**
 * Asks launchd to start the panel. One that already runs is left as it is, and one that ended
 * with the last session is loaded again.
 * @param options - Whose.
 * @returns `no-service` if it was not left in the background; `failed` if launchd says so.
 * @example await startService({ home: homedir(), uid: 501 })
 */
export async function startService(
  options: ServiceOptions,
): Promise<"starting" | "no-service" | "failed"> {
  const { home, uid, launchctl = "/bin/launchctl" } = options;
  const library = join(home, "Library");
  const file = [
    join(library, "Application Support", "topics-board.plist"),
    // NOTE: where it was until 0.2.0.
    join(library, "LaunchAgents", `${LABEL}.plist`),
  ].find((one) => existsSync(one));

  if (file === undefined) return "no-service";
  const isStarted =
    (await tell(launchctl, "kickstart", `gui/${uid}/${LABEL}`)) ||
    (await tell(launchctl, "bootstrap", `gui/${uid}`, file));

  return isStarted ? "starting" : "failed";
}
