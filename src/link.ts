/** @file `topics-board link`: the address of the panel for the phone. */
import { ConfigError, readConfig, updateConfig } from "./config.js";
import { healthOf, isTaken } from "./health.js";
import { messages } from "./messages.js";
import type { Output } from "./output.js";
import { programsOf, type Programs } from "./programs.js";
import { clearOldPorts } from "./old-ports.js";
import { LinkError, oldNames, publish, unpublish } from "./publish.js";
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
  const { port } = readConfig(env);
  const isRunning = (await healthOf(port)) !== null;
  if (!isRunning && (await isTaken(port))) {
    throw new LinkError(texts.notPanel(port));
  }

  await updateConfig(env, { tailscale: true });
  let address: string;
  let notSecured: string | null = null;
  try {
    address = await publish(port, programs, {
      onNotSecured: (reason) => {
        notSecured = reason;
      },
    });
  } catch (error) {
    if (!(error instanceof LinkError)) throw error;
    // NOTE: the setting stays on, so the panel tries again.
    throw new LinkError(`${error.message}\n${texts.later}`);
  }

  say(texts.done(address));
  if (canDraw) say(`\n${qrOf(address)}\n`);
  say(texts.howTo);
  if (address.startsWith("http:")) say(notSecured ?? texts.noCertificates);
  if (!isRunning) say(texts.notRunning);
  await clearOldPorts(port, programs, say);
  await tellOldNames(port, programs, say);
}

/**
 * Tells of the older names of this computer that are left in Tailscale.
 * @param port - Where the panel listens.
 * @param programs - How to find tailscale.
 * @param say - Writes a line for the user.
 * @throws LinkError, for the user.
 */
async function tellOldNames(
  port: number,
  programs: Programs,
  say: Output["say"],
): Promise<void> {
  for (const name of await oldNames(port, programs)) {
    say(texts.oldName(name, port));
  }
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
  await clearOldPorts(port, programs, say);
  await tellOldNames(port, programs, say);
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

    return 1;
  }
}
