/** @file Runs a program with a list of arguments, for a limited time and output. */
import {
  spawn,
  type ChildProcess,
  type ChildProcessByStdio,
} from "node:child_process";
import type { Readable } from "node:stream";

/** Where and how a program runs. */
export interface RunOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  /** The most it may write, in all. */
  maxBytes: number;
  /** Stops it before. */
  signal?: AbortSignal;
}

/** How a program ended. */
export interface Ran {
  /** Its exit code; null if it did not start, was stopped or died by a signal. */
  code: number | null;
  stdout: string;
  stderr: string;
  /** Why it was stopped, if it was. */
  stopped: "timeout" | "output" | "signal" | null;
}

/**
 * Stops a program and what it started: the runners of packages leave children behind.
 * @param child - The program, first of its own group.
 */
function stopGroup(child: ChildProcess): void {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }

  child.stdout?.destroy();
  child.stderr?.destroy();
}

/**
 * Runs a program without a shell and without input. It never throws: one that cannot start
 * gives the reason in `stderr`.
 * @param file - Its path.
 * @param args - Its arguments.
 * @param options - Where, with what and for how long.
 * @returns How it ended and what it wrote.
 * @example (await run("/usr/bin/git", ["status"], options)).code // 0
 */
export async function run(
  file: string,
  args: readonly string[],
  options: RunOptions,
): Promise<Ran> {
  const { cwd, env, timeoutMs, maxBytes, signal } = options;

  return new Promise((resolve) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;

    let child: ChildProcessByStdio<null, Readable, Readable>;
    try {
      child = spawn(file, args, {
        cwd,
        env,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
    } catch (error) {
      const stderr = error instanceof Error ? error.message : String(error);
      resolve({ code: null, stdout: "", stderr, stopped: null });

      return;
    }

    /**
     * Gives the result; only the first call counts.
     * @param code - The exit code, if any.
     * @param stopped - Why it was stopped, if it was.
     */
    const finish = (code: number | null, stopped: Ran["stopped"]): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        stopped,
      });
    };

    /**
     * Stops it before its end.
     * @param why - The reason.
     */
    const stop = (why: Exclude<Ran["stopped"], null>): void => {
      stopGroup(child);
      finish(null, why);
    };

    /** Stops it because it was asked from outside. */
    const abort = (): void => {
      stop("signal");
    };

    const timer = setTimeout(() => stop("timeout"), timeoutMs);

    /**
     * Keeps what it writes, up to the limit.
     * @param chunks - Where.
     * @returns What takes each piece.
     */
    const keepIn =
      (chunks: Buffer[]) =>
      (chunk: Buffer): void => {
        size += chunk.length;
        if (size > maxBytes) stop("output");
        else chunks.push(chunk);
      };

    child.stdout.on("data", keepIn(out));
    child.stderr.on("data", keepIn(err));
    child.on("error", (error) => {
      err.push(Buffer.from(error.message));
      finish(null, null);
    });
    child.on("close", (code) => finish(code, null));
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}
