#!/usr/bin/env node
/** @file `topics-board` CLI. Exits 0 on success, 1 on failure and 2 on bad usage. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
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
  const isServe = command === "serve" && others.length === 0;
  if (command !== undefined && !isServe) return refuse(unknown);
  if (flags.port !== undefined && !isServe) return refuse(unknown);

  if (!isServe || flags.version || flags.help) {
    process.stdout.write(`${flags.version ? version() : messages.help}\n`);

    return 0;
  }

  const port = flags.port === undefined ? undefined : portOf(flags.port);
  if (port === null) return refuse(messages.server.badPort);
  const code = await serve(process.env, port, version());

  // NOTE: a read that goes on would keep the process alive, and nobody waits for it.
  process.exit(code);
}

process.exitCode = await run(process.argv.slice(2));
