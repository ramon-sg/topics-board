/** @file Where a command writes what it tells the user. */

/** What a command writes with, a line at a time. */
export interface Output {
  say: (line: string) => void;
  /** For what went wrong or needs care. */
  warn: (line: string) => void;
  /** Whether a drawing with colors can be seen there. */
  canDraw: boolean;
}

/** The terminal of the user. */
export const TERMINAL: Output = {
  say: (line) => {
    process.stdout.write(`${line}\n`);
  },
  warn: (line) => {
    process.stderr.write(`${line}\n`);
  },
  canDraw: process.stdout.isTTY && process.env.TERM !== "dumb",
};
