/** @file The address for the phone of a panel that is in the background. */
import { setTimeout as sleep } from "node:timers/promises";
import { readConfig } from "./config.js";
import { tellPhone } from "./link.js";
import { messages } from "./messages.js";
import type { Output } from "./output.js";
import { programsOf, type Programs } from "./programs.js";
import { LinkError, linkNow } from "./publish.js";

/** How long the panel may take to publish itself, and how often it is looked at. */
const WAIT_MS = 15_000;
const POLL_MS = 500;

/**
 * Waits for the panel to be published, and shows its address and its QR. Without Tailscale, or
 * with the settings against it, there is nothing to wait for.
 * @param env - The environment of the panel.
 * @param page - The page of the repo; empty for the panel.
 * @param output - Where to write.
 * @throws Error if it could not for a reason nobody expects.
 * @example await waitForPhone(process.env, "/widgets", TERMINAL)
 */
export async function waitForPhone(
  env: NodeJS.ProcessEnv,
  page: string,
  output: Output,
): Promise<void> {
  const { port, tailscale } = readConfig(env);
  const programs = programsOf(env);
  if (!tailscale || programs.find("tailscale") === null) return;
  const until = Date.now() + WAIT_MS;
  let address: string | null = null;
  try {
    /* oxlint-disable eslint/no-await-in-loop -- each look waits for the one before */
    while (address === null && Date.now() < until) {
      address = await linkNow(port, programs);
      if (address === null) await sleep(POLL_MS);
    }
    /* oxlint-enable eslint/no-await-in-loop */
  } catch (error) {
    if (!(error instanceof LinkError)) throw error;
    output.warn(error.message);

    return;
  }

  if (address !== null) tellPhone(address, page, output);
}

/**
 * Where the panel is published.
 * @param port - The one of the panel.
 * @param programs - How to find tailscale.
 * @returns It, for the user.
 * @throws Error if it could not for a reason nobody expects.
 * @example await linkText(4790, programs)
 */
export async function linkText(
  port: number,
  programs: Programs,
): Promise<string> {
  const texts = messages.service;
  try {
    return texts.link(await linkNow(port, programs));
  } catch (error) {
    if (!(error instanceof LinkError)) throw error;

    return texts.noLink(error.message);
  }
}
