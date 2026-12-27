#!/usr/bin/env node
/** @file `topics-board` CLI. Exits 0 on success and 2 on bad usage. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { messages } from "./messages.js";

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
 * Runs the command line.
 * @param args - The arguments.
 * @returns The exit code.
 */
function run(args: string[]): number {
  let flags;
  try {
    ({ values: flags } = parseArgs({
      args,
      options: {
        help: { type: "boolean", short: "h" },
        version: { type: "boolean" },
      },
    }));
  } catch {
    process.stderr.write(`${messages.unknown(args.join(" "))}\n`);

    return BAD_USAGE;
  }

  process.stdout.write(`${flags.version ? version() : messages.help}\n`);

  return 0;
}

process.exitCode = run(process.argv.slice(2));
