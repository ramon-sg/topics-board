/** @file Writes a command for a shell, for the terminals that only take text. */
import { messages } from "./messages.js";

/** What would end the line or be taken as a key. */
const CONTROL = /\p{Cc}/u;

/**
 * Quotes an argument, so any shell takes it as it is.
 * @param argument - It.
 * @returns It between single quotes.
 * @throws Error if it has a control character: typed in a terminal, it would be a key.
 */
function quote(argument: string): string {
  if (CONTROL.test(argument)) throw new Error(messages.terminal.control);

  return `'${argument.replaceAll("'", String.raw`'\''`)}'`;
}

/**
 * A command as one line of a shell.
 * @param argv - The program and its arguments.
 * @returns The line, with every one of them quoted.
 * @throws Error if one has a control character.
 * @example commandLine(["echo", "it's"]) // `'echo' 'it'\''s'`
 */
export function commandLine(argv: readonly string[]): string {
  return argv.map(quote).join(" ");
}
