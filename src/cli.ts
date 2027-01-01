#!/usr/bin/env node
/** @file `topics-board` CLI. Exits 0 on success, 1 on failure and 2 on bad usage. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { manageApp } from "./app-build.js";
import { MAX_PORT, MIN_PORT } from "./config.js";
import { link } from "./link.js";
import { messages } from "./messages.js";
import { TERMINAL } from "./output.js";
import { serve } from "./serve.js";
import { repoHere } from "./opened-from.js";
import { service } from "./service.js";

/** The exit code of bad usage. */
const BAD_USAGE = 2;

/**
 * This package's version. Both `dist/` and `bundle/` are one folder below its package.json.
 * @returns It.
 */
function version(): string {
  const file = new URL("../package.json", import.meta.url);

  return (JSON.parse(readFileSync(file, "utf8")) as { version: string })
    .version;
}

/**
 * Reads the number of a port.
 * @param written - What was given.
 * @returns It; null if it is not one a user may listen on. 0 is any that is free.
 */
function portOf(written: string): number | null {
  const port = /^\d{1,5}$/u.test(written) ? Number(written) : -1;

  return port === 0 || (port >= MIN_PORT && port <= MAX_PORT) ? port : null;
}

/**
 * Says what is wrong with how it was called.
 * @param text - It.
 * @returns The exit code.
 */
function refuse(text: string): number {
  process.stderr.write(`${text}\n`);

  return BAD_USAGE;
}

/** The options that are only of some command. */
interface Flags {
  /** Only for `serve`. */
  port?: string;
  /** Only for `serve` and `on`. */
  "no-tailscale"?: boolean;
  /** Only for `serve`. */
  "no-app"?: boolean;
  /** Only for `link`, as `repo`, which does not go with it. */
  off?: boolean;
  repo?: string;
}

/** What the commands need besides `serve`. */
const COMMAND = { env: process.env, ...TERMINAL };

/** The commands other than `serve`, by their words. */
const COMMANDS: Partial<Record<string, (flags: Flags) => Promise<number>>> = {
  "app install": async () => manageApp("install", process.env, version()),
  "app remove": async () => manageApp("remove", process.env, version()),
  link: async ({ off = false, repo = repoHere(process.env)?.name }) =>
    link(off, { ...COMMAND, ...(repo !== undefined && { repo }) }),
  on: async (flags) =>
    service("install", {
      ...COMMAND,
      isLocal: flags["no-tailscale"] === true,
    }),
  off: async () => service("remove", COMMAND),
  status: async () => service("status", COMMAND),
  // NOTE: how they were called until 0.2.0, which agent-kitchen 0.18 left in package.json.
  "service install": async () => service("install", COMMAND),
  "service remove": async () => service("remove", COMMAND),
  "service status": async () => service("status", COMMAND),
};

/**
 * Whether what was asked is not a command, or has an option of another one.
 * @param words - The words of the command.
 * @param flags - The options.
 * @returns True if so.
 */
function isMisused(words: string, flags: Flags): boolean {
  const isKnown =
    words === "" || words === "serve" || Object.hasOwn(COMMANDS, words);

  return (
    !isKnown ||
    (flags.port !== undefined && words !== "serve") ||
    (flags["no-app"] === true && words !== "serve") ||
    (flags["no-tailscale"] === true && words !== "serve" && words !== "on") ||
    (flags.off === true && (words !== "link" || flags.repo !== undefined)) ||
    (flags.repo !== undefined && words !== "link")
  );
}

/**
 * Runs the command line.
 * @param args - The arguments.
 * @returns The exit code.
 */
async function run(args: string[]): Promise<number> {
  const unknown = messages.unknown(args.join(" "));
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        version: { type: "boolean" },
        port: { type: "string" },
        "no-tailscale": { type: "boolean" },
        "no-app": { type: "boolean" },
        off: { type: "boolean" },
        repo: { type: "string" },
      },
    });
  } catch {
    return refuse(unknown);
  }

  const { values: flags, positionals } = parsed;
  const words = positionals.join(" ");
  if (isMisused(words, flags)) return refuse(unknown);

  if (words === "" || flags.version || flags.help) {
    process.stdout.write(`${flags.version ? version() : messages.help}\n`);

    return 0;
  }

  const command = COMMANDS[words];
  if (command !== undefined) return command(flags);

  const port = flags.port === undefined ? undefined : portOf(flags.port);
  if (port === null) return refuse(messages.server.badPort);
  const code = await serve(
    process.env,
    {
      port,
      isLocal: flags["no-tailscale"] === true,
      hasApp: flags["no-app"] !== true,
    },
    version(),
  );

  // NOTE: a read that goes on would keep the process alive, and nobody waits for it.
  process.exit(code);
}

process.exitCode = await run(process.argv.slice(2));
