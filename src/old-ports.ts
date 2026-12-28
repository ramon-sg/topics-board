/**
 * @file The ports where the panel was published before the settings said another one. One is
 * taken away only if the panel wrote down that it published it: a person may publish a
 * program of theirs in the same way.
 */
import { healthOf, isTaken } from "./health.js";
import { messages } from "./messages.js";
import { notedPorts } from "./noted-ports.js";
import type { Programs } from "./programs.js";
import { LinkError, publishedPorts, unpublish } from "./publish.js";
import type { Scheme } from "./serve-status.js";

const texts = messages.link;

/**
 * Takes away the panel from the ports it had before, where it no longer answers. What may be
 * of the person is only told, with the command that takes it away. If Tailscale does not say
 * what is published, there is nothing to tell.
 * @param port - The one of now.
 * @param programs - How to find tailscale.
 * @param say - Writes a line for the user.
 * @throws Error if it failed for a reason nobody expects.
 * @example await clearOldPorts(4790, programs, console.log)
 */
export async function clearOldPorts(
  port: number,
  programs: Programs,
  say: (line: string) => void,
): Promise<void> {
  let all: Awaited<ReturnType<typeof publishedPorts>>;
  try {
    all = await publishedPorts(programs);
  } catch (error) {
    if (error instanceof LinkError) return;
    throw error;
  }

  for (const old of all.filter((one) => one.port !== port)) {
    // oxlint-disable-next-line no-await-in-loop -- each one may change what is published
    const text = await clearOne(old, programs);
    if (text !== null) say(text);
  }
}

/**
 * Looks at one of them, and takes it away if it is of the panel and nothing answers there.
 * @param old - It.
 * @param old.port - Which one.
 * @param old.scheme - How it is published.
 * @param programs - How to find tailscale.
 * @returns What to tell the user; null if nothing.
 */
async function clearOne(
  { port, scheme }: { port: number; scheme: Scheme },
  programs: Programs,
): Promise<string | null> {
  const command = `tailscale serve --${scheme}=${port} off`;
  const isOurs = notedPorts(programs.env).includes(port);
  if (await isTaken(port)) {
    // NOTE: a panel that still runs there, or a program that the person publishes.
    if (!isOurs || (await healthOf(port)) !== null) return null;

    return texts.oldPortUsed(port, command);
  }

  return isOurs
    ? takeAway(port, programs, command)
    : texts.oldPortMaybe(port, command);
}

/**
 * Takes one away.
 * @param port - It.
 * @param programs - How to find tailscale.
 * @param command - How a person would do it.
 * @returns What happened, for the user.
 * @throws Error if it failed for a reason nobody expects.
 */
async function takeAway(
  port: number,
  programs: Programs,
  command: string,
): Promise<string> {
  try {
    await unpublish(port, programs);

    return texts.oldPortRemoved(port);
  } catch (error) {
    if (!(error instanceof LinkError)) throw error;

    return texts.oldPortLeft(port, command);
  }
}
