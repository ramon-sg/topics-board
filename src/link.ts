/** @file `topics-board link`: the address of the panel for the phone. */
import { ConfigError, updateConfig } from "./config.js";
import { healthOf } from "./health.js";
import { messages } from "./messages.js";
import type { Output } from "./output.js";
import { programsOf, type Programs } from "./programs.js";
import { LinkError, publish, unpublish } from "./publish.js";
import { qrOf } from "./qr.js";

/** What the command uses. */
export interface LinkCommand extends Output {
  env: NodeJS.ProcessEnv;
  programs?: Programs;
}

const texts = messages.link;

/**
 * Publishes the panel and shows its address.
 * @param command - What to use.
 * @throws ConfigError or LinkError, for the user.
 */
async function turnOn(command: LinkCommand): Promise<void> {
  const { env, say, canDraw, programs = programsOf(env) } = command;
  const { port } = await updateConfig(env, { tailscale: true });
  const address = await publish(port, programs);
  say(texts.done(address));
  if (canDraw) say(`\n${qrOf(address)}\n`);
  say(texts.howTo);
  if ((await healthOf(port)) === null) say(texts.notRunning);
}

/**
 * Stops publishing the panel.
 * @param command - What to use.
 * @throws ConfigError or LinkError, for the user.
 */
async function turnOff(command: LinkCommand): Promise<void> {
  const { env, say, programs = programsOf(env) } = command;
  // NOTE: first the setting, or the panel would publish it again.
  const { port } = await updateConfig(env, { tailscale: false });
  say(texts.off[await unpublish(port, programs)](port));
}

/**
 * Runs `topics-board link`.
 * @param isOff - Whether to undo it.
 * @param command - What to use.
 * @returns The exit code: 1 if it could not, and says why.
 * @throws Error if it could not for a reason nobody expects.
 * @example await link(false, { env: process.env, ...TERMINAL })
 */
export async function link(
  isOff: boolean,
  command: LinkCommand,
): Promise<number> {
  try {
    await (isOff ? turnOff(command) : turnOn(command));

    return 0;
  } catch (error) {
    if (!(error instanceof ConfigError || error instanceof LinkError)) {
      throw error;
    }

    command.warn(error.message);
    // NOTE: the setting stays on, so the panel tries again.
    if (error instanceof LinkError && !isOff) command.warn(texts.later);

    return 1;
  }
}
