/** @file Opens the Mac app with the panel, or tells how to have it. */
import { installedApp } from "./app-install.js";
import { ConfigError, readConfig } from "./config.js";
import { messages } from "./messages.js";
import type { Output } from "./output.js";
import type { Programs } from "./programs.js";
import { run } from "./run.js";

const LIMITS = { timeoutMs: 10_000, maxBytes: 100_000 };

/** What it needs. */
export interface OpenAppTools extends Pick<Output, "say"> {
  env: NodeJS.ProcessEnv;
  programs: Programs;
  platform: string;
}

/**
 * Whether the settings ask for the app.
 * @param env - Where they are.
 * @returns False too if they cannot be read.
 * @throws Error if they could not for a reason nobody expects.
 */
function isWanted(env: NodeJS.ProcessEnv): boolean {
  try {
    return readConfig(env).app;
  } catch (error) {
    if (error instanceof ConfigError) return false;
    throw error;
  }
}

/**
 * Opens the app of the panel that was just opened. One that is open comes to the front.
 * Without it, it tells how to install it. Only on a Mac.
 * @param tools - What to use.
 * @throws Error if it could not for a reason nobody expects.
 * @example await openApp({ env: process.env, programs, platform: "darwin", say })
 */
export async function openApp(tools: OpenAppTools): Promise<void> {
  const { env, programs, platform, say } = tools;
  if (platform !== "darwin" || !isWanted(env)) return;
  const texts = messages.app;
  const app = installedApp(env);
  if (app === null) {
    say(texts.howToHave);

    return;
  }

  const open = programs.find("open");
  const ran =
    open === null
      ? null
      : await run(open, [app], { cwd: "/", env: programs.env, ...LIMITS });

  say(ran?.code === 0 ? texts.opened : texts.notOpened);
}
