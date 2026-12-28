/**
 * @file Opens a command in a terminal: cmux or, without it, the default one of the Mac, with a
 * `.command` file. Never in both.
 */
import { randomUUID } from "node:crypto";
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CMUX_TIMES,
  hasCmux,
  openInCmux,
  type CmuxTimes,
  type TerminalJob,
} from "./cmux.js";
import type { Config } from "./config.js";
import { cacheFolder, isSafeCache } from "./issue-flow.js";
import { messages } from "./messages.js";
import type { Programs } from "./programs.js";
import { run } from "./run.js";
import { commandLine } from "./shell.js";
import { ID } from "./topics-data.js";

/** No terminal was opened, or it is not known; the message is for the user. */
export class TerminalError extends Error {
  /** Whether there may be one all the same: trying again could open a second one. */
  readonly maybeOpened: boolean;

  constructor(message: string, maybeOpened = false) {
    super(message);
    this.maybeOpened = maybeOpened;
  }
}

/** What opening a terminal needs. */
export interface TerminalTools {
  programs: Programs;
  times?: CmuxTimes;
}

/** Only the user's, and it can be run. */
const OWN_PROGRAM = 0o700;

const LIMITS = { timeoutMs: 15_000, maxBytes: 100_000 };

/**
 * Checks that a text is the id of a topic before it goes in a command.
 * @param id - It.
 * @throws Error if it is not.
 * @example assertId("list")
 */
export function assertId(id: string): void {
  if (!ID.test(id)) throw new Error(messages.terminal.badName(id));
}

/**
 * What the `.command` file says. The command runs in a login shell that is also interactive,
 * as the ones the user opens, so it finds `gh`, `git`, `node` and `claude` whatever started
 * the terminal; that shell may change folder, so it goes to its own right before.
 * @param file - Its own path: it deletes itself first.
 * @param job - What to run.
 * @returns The text.
 * @throws Error if the command cannot be written for a shell.
 */
function scriptOf(file: string, job: TerminalJob): string {
  const inside = `${commandLine(["cd", job.cwd])} && ${commandLine(job.argv)}`;

  return [
    "#!/bin/sh",
    commandLine(["rm", "-f", file]),
    `exec "\${SHELL:-/bin/zsh}" -l -i -c ${quoted(inside)}`,
    "",
  ].join("\n");
}

/**
 * One argument for a shell.
 * @param text - It.
 * @returns It, quoted.
 */
function quoted(text: string): string {
  return commandLine([text]);
}

/**
 * Opens the default terminal.
 * @param job - What to run.
 * @param programs - How to find `open`, and the environment.
 * @throws TerminalError if it cannot.
 */
async function openDefault(
  job: TerminalJob,
  programs: Programs,
): Promise<void> {
  const open = programs.find("open");
  if (open === null) throw new TerminalError(messages.terminal.noOpen);
  const folder = cacheFolder(programs.env, "terminal");
  if (!isSafeCache(folder)) {
    throw new TerminalError(messages.terminal.unsafeFolder);
  }

  chmodSync(folder, OWN_PROGRAM);
  const file = join(folder, `${job.name}-${randomUUID()}.command`);
  writeFileSync(file, scriptOf(file, job), { flag: "wx", mode: OWN_PROGRAM });
  const { code, stopped } = await run(open, [file], {
    cwd: "/",
    env: programs.env,
    ...LIMITS,
  });

  if (code === 0) return;
  // NOTE: without its file, a terminal that opens late runs nothing.
  rmSync(file, { force: true });
  throw new TerminalError(messages.terminal.noOpen, stopped !== null);
}

/**
 * Opens a command in the terminal the settings say. In `auto` it is cmux if it answers.
 * @param job - What to run; its name has to be the id of a topic.
 * @param config - Its `terminal` is used.
 * @param tools - How to find programs, and how long to wait.
 * @returns Where it opened.
 * @throws TerminalError if it did not, or if that is not known.
 * @example await openTerminal(job, readConfig(process.env), { programs })
 */
export async function openTerminal(
  job: TerminalJob,
  config: Pick<Config, "terminal">,
  tools: TerminalTools,
): Promise<"cmux" | "default"> {
  assertId(job.name);
  const { programs, times = CMUX_TIMES } = tools;
  const { silent, noCmux, notOpened, maybeOpened } = messages.terminal;
  const isOnlyCmux = config.terminal === "cmux";

  if (config.terminal !== "default") {
    if (isOnlyCmux && programs.find("cmux") === null) {
      throw new TerminalError(noCmux);
    }

    const answers = await hasCmux(programs, times);
    if (!answers && isOnlyCmux) throw new TerminalError(silent);
    const result = answers
      ? await openInCmux(job, programs, times)
      : "not-opened";

    if (result === "opened") return "cmux";
    if (result === "unknown") throw new TerminalError(maybeOpened, true);
    if (isOnlyCmux) throw new TerminalError(notOpened);
  }

  await openDefault(job, programs);

  return "default";
}
