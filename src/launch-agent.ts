/**
 * @file What the LaunchAgent says: what to run, with which `PATH` and when. launchd starts it
 * with a bare environment, so everything here has to be where it will still be tomorrow, and
 * nothing of the shell that installs it is written but where the programs are.
 */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, sep } from "node:path";
import { findProgram } from "./programs.js";
import { run } from "./run.js";
import { STOP_MS } from "./server.js";
import { CLAUDE_VARIABLE } from "./sessions.js";

/** Its name for launchd, and that of its file. */
export const LABEL = "com.ramon-sg.topics-board";

/** What the panel, and what it runs, look for. */
export const PROGRAMS = [
  "gh",
  "git",
  "claude",
  "cmux",
  "tailscale",
  "node",
  "bun",
] as const;

/** The `PATH` that launchd gives by itself. */
export const BARE_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

/** Folders in a `PATH` that go away with a session or a run: of cmux, fnm, bun and npx. */
const PASSING =
  /^(?:cmux-cli-shims|fnm_multishells|bun-node-.*|node_modules)$/u;

/** A folder named as a version, which an upgrade removes. */
const VERSION = /^(?:v|.*@)?\d+\.\d+(?:\.\d+)?(?:[-_+].*)?$/u;

/** The oldest Node that runs the panel. */
const OLDEST_NODE = 20;

/** How long a runtime may take to say its version. */
const TRY_LIMITS = { timeoutMs: 10_000, maxBytes: 100_000 };

const SECOND_MS = 1000;

/** For what the panel does after it stops waiting for a close. */
const SLACK_SECONDS = 30;

/** How long launchd waits after telling it to end: more than the panel waits for a close. */
export const EXIT_SECONDS = STOP_MS / SECOND_MS + SLACK_SECONDS;

/** The least time between two starts, so a busy port does not make it spin. */
const THROTTLE_SECONDS = 30;

/** What the file of the LaunchAgent says of this computer. */
export interface AgentPlaces {
  /** The node or bun that runs the panel. */
  runtime: string;
  /** The installed program. */
  cli: string;
  log: string;
  path: string;
  /** The folder of Claude Code, if the person has it in another place. */
  claude?: string | null;
  /** Whether not to publish the panel in Tailscale. */
  isLocal?: boolean;
}

/**
 * Writes a text so XML takes it as it is.
 * @param text - Any.
 * @returns It, escaped.
 * @example escapeXml("a & b") // "a &amp; b"
 */
export function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * The file of the LaunchAgent. The same places give the same text.
 * @param places - Where everything is, in absolute paths.
 * @returns It.
 * @example plistOf({ runtime, cli, log, path })
 */
export function plistOf(places: AgentPlaces): string {
  const [runtime, cli, log, path] = [
    places.runtime,
    places.cli,
    places.log,
    places.path,
  ].map((value) => `<string>${escapeXml(value)}</string>`);

  const local = places.isLocal ? "\n    <string>--no-tailscale</string>" : "";
  const claude = places.claude
    ? `
    <key>${CLAUDE_VARIABLE}</key>
    <string>${escapeXml(places.claude)}</string>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    ${runtime}
    ${cli}
    <string>serve</string>${local}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    ${path}${claude}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>${THROTTLE_SECONDS}</integer>
  <key>ExitTimeOut</key>
  <integer>${EXIT_SECONDS}</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  ${log}
  <key>StandardErrorPath</key>
  ${log}
</dict>
</plist>
`;
}

/**
 * The `PATH` written in the file of the LaunchAgent.
 * @param plist - The file.
 * @returns It; the one of launchd if it has none.
 * @example pathIn(plistOf(places)) // "/opt/homebrew/bin:/usr/bin:…"
 */
export function pathIn(plist: string): string {
  return valueIn(plist, "PATH") ?? BARE_PATH;
}

/**
 * The folder of Claude Code written in the file of the LaunchAgent.
 * @param plist - The file.
 * @returns It; null if it is the usual one.
 * @example claudeIn(plistOf(places)) // null
 */
export function claudeIn(plist: string): string | null {
  return valueIn(plist, CLAUDE_VARIABLE);
}

/**
 * The folder of Claude Code that the person chose for a terminal.
 * @param env - Of the terminal.
 * @param onBad - Gets what it says when that is not a folder any program would find.
 * @returns It; null if there is none that can be used.
 * @example chooseClaude(process.env, console.warn)
 */
export function chooseClaude(
  env: NodeJS.ProcessEnv,
  onBad: (folder: string) => void,
): string | null {
  const folder = env[CLAUDE_VARIABLE];
  if (!folder) return null;
  const found = isAbsolute(folder)
    ? statSync(folder, { throwIfNoEntry: false })
    : undefined;

  if (found?.isDirectory()) return folder;
  onBad(folder);

  return null;
}

/**
 * A variable written in the file of the LaunchAgent.
 * @param plist - The file.
 * @param name - Which one.
 * @returns Its value; null if it is not there.
 */
function valueIn(plist: string, name: string): string | null {
  const [, written] =
    new RegExp(`<key>${name}</key>\\s*<string>([^<]*)</string>`, "u").exec(
      plist,
    ) ?? [];

  if (written === undefined) return null;

  return written
    .replaceAll("&apos;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

/**
 * Whether a path has a folder of a version, which goes away with an upgrade.
 * @param file - It.
 * @returns True if so.
 * @example isVersioned("/opt/homebrew/Cellar/node/24.1.0/bin/node") // true
 */
export function isVersioned(file: string): boolean {
  return dirname(file)
    .split(sep)
    .some((folder) => VERSION.test(folder));
}

/** The `PATH` of the LaunchAgent and what is not in it. */
export interface AgentPath {
  path: string;
  /** The programs that were not found. */
  missing: string[];
  /** Those that are only in a folder of their version. */
  versioned: string[];
}

/**
 * The `PATH` of the LaunchAgent: only the folders where the programs are now, without those
 * that go away with a session.
 * @param env - Its `PATH` and `HOME` are used, and nothing else of it is written.
 * @returns It.
 * @example pathOf(process.env).path // "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
 */
export function pathOf(env: NodeJS.ProcessEnv): AgentPath {
  const PATH = (env.PATH ?? "")
    .split(delimiter)
    .filter(
      (folder) =>
        isAbsolute(folder) &&
        !folder.split(sep).some((part) => PASSING.test(part)),
    )
    .join(delimiter);

  const bare = BARE_PATH.split(delimiter);
  const folders = new Set<string>();
  const missing: string[] = [];
  const versioned: string[] = [];
  for (const name of PROGRAMS) {
    const file = findProgram(name, { ...env, PATH });
    if (file === null) {
      missing.push(name);
      continue;
    }

    if (isVersioned(file)) versioned.push(name);
    if (!bare.includes(dirname(file))) folders.add(dirname(file));
  }

  return { path: [...folders, ...bare].join(delimiter), missing, versioned };
}

/**
 * Where a node or bun that runs the panel may be, those that survive an upgrade first.
 * @param home - The home folder.
 * @returns The paths; the one that runs this now is the last.
 * @example await chooseRuntime(runtimesOf("/Users/ana"), "/Users/ana")
 */
export function runtimesOf(home: string = homedir()): string[] {
  const both = ["node", "bun"];
  /**
   * Both runtimes in a folder.
   * @param folder - Where.
   * @returns Their paths.
   */
  const inFolder = (folder: string): string[] =>
    both.map((name) => join(folder, name));

  return [
    ...inFolder("/opt/homebrew/bin"),
    ...inFolder("/usr/local/bin"),
    join(home, ".bun", "bin", "bun"),
    ...inFolder(join(home, ".local", "share", "mise", "shims")),
    ...inFolder(join(home, ".asdf", "shims")),
    ...inFolder(join(home, ".volta", "bin")),
    process.execPath,
  ];
}

/**
 * Whether a runtime can run the panel when launchd starts it: with a bare environment and
 * outside any project, where the shim of a manager may have no version to use.
 * @param file - Its path.
 * @param home - The home folder.
 * @returns True if so.
 */
async function works(file: string, home: string): Promise<boolean> {
  const { code, stdout } = await run(file, ["--version"], {
    cwd: "/",
    env: { HOME: home, PATH: BARE_PATH },
    ...TRY_LIMITS,
  });

  if (code !== 0) return false;
  const isBun = basename(file) === "bun";
  const [, major] =
    (isBun ? /^(\d+)\.\d+\.\d+/u : /^v(\d+)\.\d+\.\d+/u).exec(stdout) ?? [];

  return major !== undefined && (isBun || Number(major) >= OLDEST_NODE);
}

/**
 * Chooses what runs the panel.
 * @param candidates - The paths, the best first.
 * @param home - The home folder.
 * @returns The first that works; null if none does.
 * @example await chooseRuntime(["/opt/homebrew/bin/node"], "/Users/ana")
 */
export async function chooseRuntime(
  candidates: readonly string[],
  home: string,
): Promise<string | null> {
  for (const file of candidates) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- the next one is only for if it fails
    if (await works(file, home)) return file;
  }

  return null;
}
