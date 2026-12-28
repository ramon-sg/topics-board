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
}

const LIMITS = { timeoutMs: 20_000, maxBytes: 32_000_000 };

/** Where `lsof` is in a Mac: not in the `PATH` a program gets at login. */
const LSOF = "/usr/sbin/lsof";

/** A line of `ps`: the pid, the one of its parent, the user and the program. */
const LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S.*)$/gmu;

/** How `lsof` writes in the C locale what is not plain: `\xc3`, `\n` or `\\`. */
const ESCAPE = /\\(?:x([0-9a-f]{2})|([bfnrt\\]))/gu;

/** How `ps` names a process that ended and whose parent has not noticed. */
const ENDED = "<defunct>";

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
 * Reads the folders.
 * @param output - Of `lsof -Fpn`: a line for the pid and another for its folder.
 * @returns The folder of each process.
 */
function foldersIn(output: string): Map<number, string> {
  const folders = new Map<number, string>();
  let pid = 0;
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    if (line.startsWith("n")) folders.set(pid, pathOf(line.slice(1)));
  }

  return folders;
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

  return {
    list: async () => {
      const user = String(process.getuid?.() ?? "");
      const [folders, all] = await Promise.all([
        run(
          programs.find("lsof") ?? LSOF,
          ["-w", "-a", "-u", user, "-d", "cwd", "-Fpn"],
          options,
        ),
        run(ps, ["-axww", "-o", "pid=,ppid=,uid=,comm="], options),
      ]);

      const cwds = foldersIn(folders.stdout);
      const found = [...all.stdout.matchAll(LINE)]
        .map(([, pid, ppid, uid, program = ""]) => ({
          pid: Number(pid),
          ppid: Number(ppid),
          uid: Number(uid),
          program: program.trim(),
          cwd: cwds.get(Number(pid)) ?? null,
        }))
        .filter(({ program }) => !program.endsWith(ENDED));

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
  };
}
