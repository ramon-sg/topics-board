/** @file Starts the panel: the service that `topics-board service install` leaves. */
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
 * Asks launchd to start the panel. One that already runs is left as it is.
 * @param options - Whose.
 * @returns `no-service` if it is not installed; `failed` if launchd says so.
 * @example await startService({ home: homedir(), uid: 501 })
 */
export async function startService(
  options: ServiceOptions,
): Promise<"starting" | "no-service" | "failed"> {
  const { home, uid, launchctl = "/bin/launchctl" } = options;
  const file = join(home, "Library", "LaunchAgents", `${LABEL}.plist`);
  if (!existsSync(file)) return "no-service";

  return new Promise((resolve) => {
    execFile(
      launchctl,
      ["kickstart", `gui/${uid}/${LABEL}`],
      { timeout: LIMIT_MS },
      (error) => resolve(error === null ? "starting" : "failed"),
    );
  });
}
