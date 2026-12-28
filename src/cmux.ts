/**
 * @file The terminals of cmux. It may take long to answer, and an order whose answer is late
 * may have been carried out: then it is asked what there is, and nothing is taken for granted.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { isObject } from "./json.js";
import { realPath } from "./paths.js";
import type { Workspace } from "./places.js";
import type { Programs } from "./programs.js";
import { run, type Ran } from "./run.js";
import { commandLine } from "./shell.js";

/** How long cmux is waited for, in milliseconds. */
export interface CmuxTimes {
  /** To say it is there. */
  pingMs: number;
  /** To carry out an order. */
  commandMs: number;
  /** For what a late order was to do to be seen. */
  lookMs: number;
  /** For a terminal to have nothing running. */
  closeMs: number;
  pollMs: number;
}

/** The usual waits. */
export const CMUX_TIMES: CmuxTimes = {
  pingMs: 3000,
  commandMs: 10_000,
  lookMs: 10_000,
  closeMs: 5000,
  pollMs: 200,
};

/** The open terminals, as far as cmux says. */
export interface Workspaces {
  /** False if cmux is not there or did not say: then there may be some. */
  answered: boolean;
  workspaces: Workspace[];
}

/** What to open. */
export interface TerminalJob {
  /** The folder where it runs. */
  cwd: string;
  argv: readonly string[];
  /** The id of the topic. */
  name: string;
  /** The title of its group; null if it is loose. */
  group: string | null;
}

const MAX_BYTES = 16_000_000;

/** The longest name of a group. */
const NAME_LENGTH = 60;

/** How cmux says it did not carry out an order in time. */
const LATE = /timed out/iu;

/**
 * How cmux says that it took no order: it is not running, it lets nobody in without a password
 * or from outside, or it does not know the command or something it was given.
 */
const REFUSED =
  /^(?:[\w -]{1,40}: ){0,3}(?:socket not found|cmux is not running|failed to connect|connection refused|access denied|authentication (?:required|failed)|invalid password|auth_required|unknown (?:command|method|flag|option)|unexpected argument|method_not_found|invalid_params|invalid argument|--[\w-]+ (?:must be|requires) )/imu;

/** What cmux says if something runs in the terminal to close. */
const RUNNING = "confirmation_required";

/**
 * Gives cmux an order.
 * @param programs - How to find it.
 * @param args - What `cmux` is run with.
 * @param timeoutMs - How long it may take.
 * @returns How it ended; null if there is no cmux.
 */
async function order(
  programs: Programs,
  args: readonly string[],
  timeoutMs: number,
): Promise<Ran | null> {
  const file = programs.find("cmux");
  if (file === null) return null;

  return run(file, args, {
    cwd: "/",
    env: { ...programs.env, CMUX_QUIET: "1" },
    timeoutMs,
    maxBytes: MAX_BYTES,
  });
}

/**
 * Whether cmux refused an order, so it will not be carried out.
 * @param ran - How it ended; null if there is no cmux.
 * @returns False if it ran out of time, or if what it says is not known to be a refusal.
 */
function isRejected(ran: Ran | null): boolean {
  return (
    ran === null ||
    (ran.stopped === null &&
      ran.code !== null &&
      REFUSED.test(ran.stderr) &&
      !LATE.test(ran.stderr))
  );
}

/**
 * The list cmux answered with.
 * @param ran - How the order ended.
 * @param field - The one that holds it; null if it is the whole answer.
 * @returns Its objects; null if it is not one.
 */
function listOf(
  ran: Ran | null,
  field: string | null,
): Array<Record<string, unknown>> | null {
  if (ran?.code !== 0) return null;

  try {
    const data: unknown = JSON.parse(ran.stdout);
    const list = field !== null && isObject(data) ? data[field] : data;

    return Array.isArray(list) ? list.filter(isObject) : null;
  } catch {
    return null;
  }
}

/**
 * Whether cmux is there and takes orders from this process.
 * @param programs - How to find it.
 * @param times - How long it is waited for.
 * @returns False if it does not answer in time either.
 * @example await hasCmux(programsOf(process.env))
 */
export async function hasCmux(
  programs: Programs,
  times: CmuxTimes = CMUX_TIMES,
): Promise<boolean> {
  return (await order(programs, ["ping"], times.pingMs))?.code === 0;
}

/**
 * The terminals open in cmux, of every window.
 * @param programs - How to find it.
 * @param times - How long it is waited for.
 * @returns Them, by their real folder; none and `answered: false` if one window is not known.
 * @example (await listWorkspaces(programsOf(process.env))).workspaces
 */
export async function listWorkspaces(
  programs: Programs,
  times: CmuxTimes = CMUX_TIMES,
): Promise<Workspaces> {
  const unknown: Workspaces = { answered: false, workspaces: [] };
  const windows = listOf(
    await order(programs, ["--json", "list-windows"], times.commandMs),
    null,
  );

  if (windows === null) return unknown;
  const lists = await Promise.all(
    windows.map(async ({ id }) =>
      listOf(
        await order(
          programs,
          ["--json", "workspace", "list", "--window", String(id)],
          times.commandMs,
        ),
        "workspaces",
      ),
    ),
  );

  const known = lists.filter((list) => list !== null);
  if (known.length < lists.length) return unknown;

  return {
    answered: true,
    workspaces: known.flat().map((one) => ({
      ref: String(one.ref),
      title: String(one.title),
      cwd: realPath(String(one.current_directory)),
    })),
  };
}

/**
 * Finds a group of terminals by its name, or makes it.
 * @param name - The title of a group of topics. It is anyone's text: what could pass for an
 *   option or a key is taken out.
 * @param cwd - Its folder, if it is made.
 * @param programs - How to find cmux.
 * @param times - How long it is waited for.
 * @returns Its `ref`; null if cmux gives none, and the terminal goes without a group.
 */
async function groupRef(
  name: string,
  cwd: string,
  programs: Programs,
  times: CmuxTimes,
): Promise<string | null> {
  const clean = name
    .replaceAll(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/^[-\s]+/u, "")
    .slice(0, NAME_LENGTH)
    .trim();

  if (clean === "") return null;
  const groups = listOf(
    await order(
      programs,
      ["workspace-group", "list", "--json"],
      times.commandMs,
    ),
    "groups",
  );

  if (groups === null) return null;
  const found = groups.find((group) => group.name === clean);
  if (found !== undefined) return String(found.ref);

  const made = await order(
    programs,
    ["workspace-group", "create", "--name", clean, "--cwd", cwd, "--json"],
    times.commandMs,
  );

  try {
    const data: unknown = JSON.parse(made?.code === 0 ? made.stdout : "");
    const group = isObject(data) ? data.group : null;

    return isObject(group) && typeof group.ref === "string" ? group.ref : null;
  } catch {
    return null;
  }
}

/**
 * Opens a terminal of cmux with a command, without giving it the focus.
 * @param job - What to open.
 * @param programs - How to find cmux.
 * @param times - How long it is waited for.
 * @returns `not-opened` only if cmux refused; `unknown` if it may be open, or come up late:
 *   opening another one could make two.
 * @throws Error if the command cannot be written for a shell.
 * @example await openInCmux(job, programsOf(process.env)) // "opened"
 */
export async function openInCmux(
  job: TerminalJob,
  programs: Programs,
  times: CmuxTimes = CMUX_TIMES,
): Promise<"opened" | "not-opened" | "unknown"> {
  const { cwd, argv, name } = job;
  const command = commandLine(argv);
  const before = await listWorkspaces(programs, times);
  if (!before.answered) return "not-opened";

  const group =
    job.group === null ? null : await groupRef(job.group, cwd, programs, times);

  const create = ["workspace", "create", "--name", name, "--cwd", cwd];
  create.push("--command", command, "--focus", "false");
  if (group !== null) {
    create.push("--group", group, "--group-placement", "end");
  }

  const ran = await order(programs, create, times.commandMs);
  if (ran?.code === 0) return "opened";
  const old = new Set(before.workspaces.map(({ ref }) => ref));
  const rejected = isRejected(ran);
  const until = Date.now() + (rejected ? 0 : times.lookMs);
  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each look waits for the one before
    const { answered, workspaces } = await listWorkspaces(programs, times);
    if (workspaces.some(({ ref, title }) => title === name && !old.has(ref))) {
      return "opened";
    }

    if (Date.now() >= until) {
      return rejected && answered ? "not-opened" : "unknown";
    }

    // oxlint-disable-next-line eslint/no-await-in-loop -- it is a pause
    await sleep(times.pollMs);
  }
}

/**
 * Closes a terminal of cmux if nothing runs in it. It is never forced: the person may be
 * using it for something else.
 * @param ref - Which one.
 * @param title - What it is called: with another name it is no longer the same one.
 * @param programs - How to find cmux.
 * @param times - How long it is waited for.
 * @returns Whether it is known not to be there.
 * @example await closeWorkspace("workspace:3", "list", programsOf(process.env))
 */
export async function closeWorkspace(
  ref: string,
  title: string,
  programs: Programs,
  times: CmuxTimes = CMUX_TIMES,
): Promise<boolean> {
  let until: number | null = null;
  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try waits for the one before
    const { answered, workspaces } = await listWorkspaces(programs, times);
    const isThere = workspaces.some(
      (one) => one.ref === ref && one.title === title,
    );

    if (answered && !isThere) return true;
    if (until !== null && Date.now() >= until) return false;
    const ran = answered
      ? // oxlint-disable-next-line eslint/no-await-in-loop -- each try waits for the one before
        await order(programs, ["workspace", "close", ref], times.commandMs)
      : null;

    if (ran?.code === 0) return true;
    const isRunning = ran?.stderr.includes(RUNNING) ?? false;
    // NOTE: from the first failure on, and with one more look at the end: it may close late.
    until ??= Date.now() + (isRunning ? times.closeMs : times.lookMs);
    // oxlint-disable-next-line eslint/no-await-in-loop -- it is a pause
    await sleep(times.pollMs);
  }
}
