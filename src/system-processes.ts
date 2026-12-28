/**
 * @file The processes of this computer and the folder each one runs in, with `ps` and `lsof`.
 * A list that may not be whole is an error: a folder would be deleted under what is missing.
 */
import type { Programs } from "./programs.js";
import { run } from "./run.js";

/** A process. */
export interface SystemProcess {
  pid: number;
  ppid: number;
  uid: number;
  /** Its path or, on some systems, only its name. */
  program: string;
  /** Its real path; null if it is of another user or not known. */
  cwd: string | null;
}

/** What closing a topic asks of the system. */
export interface Processes {
  /** Every process there is. */
  list: () => Promise<SystemProcess[]>;
  /** The whole command of one; null if it is not there. */
  commandOf: (pid: number) => Promise<string | null>;
  /**
   * The files with code that each one has open, its real program among them whatever the name
   * it was run by. One that is gone, or that cannot be told, is not there.
   */
  executablesOf: (pids: readonly number[]) => Promise<Map<number, string[]>>;
}

const LIMITS = { timeoutMs: 20_000, maxBytes: 32_000_000 };

/** Where `lsof` is in a Mac: not in the `PATH` a program gets at login. */
export const LSOF = "/usr/sbin/lsof";

/** A line of `ps`: the pid, the one of its parent, the user, its state and the program. */
const LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S.*)$/gmu;

/** How `lsof` writes in the C locale what is not plain: `\xc3`, `\n` or `\\`. */
const ESCAPE = /\\(?:x([0-9a-f]{2})|([bfnrt\\]))/gu;

/** The state that `ps` gives to a process that ended and whose parent has not noticed. */
const ENDED = "Z";

const LETTERS: Record<string, string> = {
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

const HEX = 16;

/**
 * Reads a path of `lsof`.
 * @param written - It, with escapes.
 * @returns It, as on disk.
 */
function pathOf(written: string): string {
  const bytes = written.replaceAll(
    ESCAPE,
    (_all, hex: string | undefined, letter = "") =>
      hex === undefined
        ? (LETTERS[letter] ?? letter)
        : String.fromCodePoint(Number.parseInt(hex, HEX)),
  );

  return Buffer.from(bytes, "latin1").toString("utf8");
}

/**
 * Reads the files of each process.
 * @param output - Of `lsof -Fpn`: a line for the pid and another for each file.
 * @returns Their paths.
 */
function filesIn(output: string): Map<number, string[]> {
  const files = new Map<number, string[]>();
  let pid = 0;
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    if (line.startsWith("n")) {
      files.set(pid, [...(files.get(pid) ?? []), pathOf(line.slice(1))]);
    }
  }

  return files;
}

/**
 * The processes of this computer.
 * @param programs - How to find and run programs.
 * @returns What lists them.
 * @example await systemProcesses(programsOf(process.env)).list()
 */
export function systemProcesses(programs: Programs): Processes {
  const options = {
    cwd: "/",
    env: { ...programs.env, LC_ALL: "C" },
    ...LIMITS,
  };

  const ps = "/bin/ps";
  const lsof = programs.find("lsof") ?? LSOF;

  return {
    list: async () => {
      const user = String(process.getuid?.() ?? "");
      const [folders, all] = await Promise.all([
        run(lsof, ["-w", "-a", "-u", user, "-d", "cwd", "-Fpn"], options),
        run(ps, ["-axww", "-o", "pid=,ppid=,uid=,stat=,comm="], options),
      ]);

      const cwds = filesIn(folders.stdout);
      const found = [...all.stdout.matchAll(LINE)]
        .filter(([, , , , state = ""]) => !state.startsWith(ENDED))
        .map(([, pid, ppid, uid, , program = ""]) => ({
          pid: Number(pid),
          ppid: Number(ppid),
          uid: Number(uid),
          program: program.trim(),
          cwd: cwds.get(Number(pid))?.at(-1) ?? null,
        }));

      // NOTE: `lsof` also ends with 1 when it says all it knows; this process has to be there.
      const isWhole =
        folders.code !== null &&
        all.code === 0 &&
        cwds.has(process.pid) &&
        found.some(({ pid }) => pid === process.pid);

      if (!isWhole) throw new Error("lsof or ps did not list the processes");

      return found;
    },
    commandOf: async (pid) => {
      const { code, stdout } = await run(
        ps,
        ["-ww", "-o", "command=", "-p", String(pid)],
        options,
      );

      return code === 0 ? stdout.trim() : null;
    },
    executablesOf: async (pids) => {
      // NOTE: without a pid, `lsof` would list them all.
      if (pids.length === 0) return new Map();
      const { code, stdout } = await run(
        lsof,
        ["-w", "-a", "-p", pids.join(","), "-d", "txt", "-Fpn"],
        options,
      );

      // NOTE: it ends with 1 if one of them is gone, and tells the others.
      return code === null ? new Map() : filesIn(stdout);
    },
  };
}
