#!/usr/bin/env node
/** @file `topics-board` CLI. Exits 0 on success, 1 on failure and 2 on bad usage. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { manageApp } from "./app-build.js";
import { MAX_PORT, MIN_PORT } from "./config.js";
import { messages } from "./messages.js";
import { serve } from "./serve.js";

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
 * What to do with the Mac app.
 * @param words - What follows `app`.
 * @returns It; null if it is not one thing it can do.
 */
function appActionOf(words: string[]): "install" | "remove" | null {
  const [action, ...others] = words;
  if (others.length > 0) return null;

  return action === "install" || action === "remove" ? action : null;
}

/**
 * Whether there is a command for some words.
 * @param words - What was written without its options.
 * @param hasPort - Whether it came with `--port`, which only `serve` takes.
 * @returns True also without any: that shows the help.
 */
function isUnderstood(words: string[], hasPort: boolean): boolean {
  const [command, ...others] = words;
  if (command === "serve") return others.length === 0;
  if (hasPort) return false;

  return (
    command === undefined || (command === "app" && appActionOf(others) !== null)
  );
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
      },
    });
  } catch {
    return refuse(unknown);
  }

  const { values: flags, positionals } = parsed;
  const [command, ...others] = positionals;
  const hasPort = flags.port !== undefined;
  if (!isUnderstood(positionals, hasPort)) return refuse(unknown);

  if (command === undefined || flags.version || flags.help) {
    process.stdout.write(`${flags.version ? version() : messages.help}\n`);

    return 0;
  }

  const action = appActionOf(others);
  if (action !== null) return manageApp(action, process.env, version());

  const port = flags.port === undefined ? undefined : portOf(flags.port);
  if (port === null) return refuse(messages.server.badPort);
  const code = await serve(process.env, port, version());

  // NOTE: a read that goes on would keep the process alive, and nobody waits for it.
  process.exit(code);
}

process.exitCode = await run(process.argv.slice(2));
