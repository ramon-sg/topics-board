/**
 * @file `topics-board app`: puts the Mac app in `~/Applications` and takes it away. It is made
 * whole in a folder of the panel and only then changes places with the one that was there. An
 * app with that name that is not ours is never touched.
 */
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { homeOf } from "./config.js";
import { withoutHome } from "./home.js";
import { cacheFolder, isSafeCache } from "./issue-flow.js";
import { messages } from "./messages.js";

/** The name of the app. */
export const APP_NAME = "Topics Board";

/** Its bundle id, and the name of the folder with its data. */
export const APP_ID = "com.ramon-sg.topics-board";

/** What a build is given. */
export interface BuildJob {
  /** An empty folder. */
  folder: string;
  arch: MacArch;
}

/** The processors of a Mac. */
export type MacArch = "arm64" | "x64";

/** What the steps need of the computer. */
export interface AppTools {
  env: NodeJS.ProcessEnv;
  platform: string;
  /** The version of Darwin. */
  release: string;
  /** The processor, also if this runs under Rosetta; null for any other. */
  arch: () => Promise<MacArch | null>;
  /** What is free in the disk of a folder. */
  freeBytes: (folder: string) => number;
  isOnline: () => Promise<boolean>;
  /** The paths of the programs that run. */
  programs: () => Promise<string[]>;
  /** Makes the app, or says what went wrong. */
  build: (job: BuildJob) => Promise<{ app: string } | { problem: string }>;
  /** Whether the signature of an app matches what it has. */
  isSigned: (app: string) => Promise<boolean>;
  rename: (from: string, to: string) => void;
  /** Tells something to the user. */
  say: (line: string) => void;
}

/** Something stops it; the message is for the user. */
class AppError extends Error {}

/** The first macOS where this Electron runs, and its Darwin. */
const OLDEST = { macos: 13, darwin: 22 };

const GB = 1_000_000_000;

/** What a build takes at its largest, with some to spare. */
const NEEDED_GB = 2;

/** How the folder of a build starts. */
const PREFIX = "build-";

/** Where the app that was there waits, in the folder of the build. */
const ASIDE = "before.app";

/** How old what is left of a build has to be to know that nobody works on it. */
const LEFTOVER_MS = 3_600_000;

/** The bundle id, in the only way the app is made: any other is not ours. */
const BUNDLE_ID = /<key>CFBundleIdentifier<\/key>\s*<string>([^<]*)<\/string>/u;

/**
 * Whether there is something in a path.
 * @param path - It. A link counts, wherever it leads.
 * @returns False if not.
 */
function isThere(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

/**
 * Whether an app is the one of topics-board.
 * @param app - Its path.
 * @returns False if it is a link, or if it cannot be told.
 */
function isOurs(app: string): boolean {
  try {
    if (!lstatSync(app).isDirectory()) return false;
    const plist = readFileSync(join(app, "Contents", "Info.plist"), "utf8");

    return BUNDLE_ID.exec(plist)?.[1] === APP_ID;
  } catch {
    return false;
  }
}

/**
 * Where the app goes.
 * @param tools - Of this computer.
 * @returns Its path.
 */
function placeOf(tools: AppTools): string {
  return join(homeOf(tools.env), "Applications", `${APP_NAME}.app`);
}

/**
 * Makes sure that what is in the place of the app can be changed.
 * @param app - The place.
 * @param tools - Of this computer.
 * @throws AppError if it is of something else, or ours and open.
 */
async function assertFree(app: string, tools: AppTools): Promise<void> {
  if (!isThere(app)) return;
  if (!isOurs(app)) throw new AppError(messages.app.foreign(app));
  const programs = await tools.programs();
  if (programs.some((program) => program.startsWith(`${app}/`))) {
    throw new AppError(messages.app.open);
  }
}

/**
 * Makes sure that the app can be made here.
 * @param tools - Of this computer.
 * @returns For which processor.
 * @throws AppError if it cannot, saying why.
 */
async function assertAble(tools: AppTools): Promise<MacArch> {
  const { onlyMac, oldSystem, badArch, noSpace, offline } = messages.app;
  if (tools.platform !== "darwin") throw new AppError(onlyMac);
  if (Number.parseInt(tools.release, 10) < OLDEST.darwin) {
    throw new AppError(oldSystem(OLDEST.macos));
  }

  const arch = await tools.arch();
  if (arch === null) throw new AppError(badArch);
  if (tools.freeBytes(homeOf(tools.env)) < NEEDED_GB * GB) {
    throw new AppError(noSpace(NEEDED_GB));
  }

  if (!(await tools.isOnline())) throw new AppError(offline);

  return arch;
}

/**
 * Deletes what builds that were interrupted left, unless it has an app that was there before.
 * @param cache - The folder with them.
 */
function deleteLeftovers(cache: string): void {
  for (const name of readdirSync(cache)) {
    const path = join(cache, name);
    const age = Date.now() - lstatSync(path).mtimeMs;
    if (
      name.startsWith(PREFIX) &&
      age > LEFTOVER_MS &&
      !isThere(join(path, ASIDE))
    ) {
      rmSync(path, { recursive: true, force: true });
    }
  }
}

/**
 * Puts the new app in its place. If it cannot, the one that was there goes back.
 * @param built - The new one.
 * @param app - The place.
 * @param folder - Where the older one waits.
 * @param tools - Of this computer.
 * @throws AppError if it cannot.
 */
function replace(
  built: string,
  app: string,
  folder: string,
  tools: AppTools,
): void {
  const { failed, notRestored } = messages.app;
  const aside = join(folder, ASIDE);
  mkdirSync(dirname(app), { recursive: true });
  const hadOne = isThere(app);
  if (hadOne) tools.rename(app, aside);
  try {
    tools.rename(built, app);
  } catch (error) {
    const reason = failed((error as Error).message);
    if (!hadOne) throw new AppError(reason);
    try {
      tools.rename(aside, app);
    } catch {
      throw new AppError(`${reason}\n${notRestored(aside)}`);
    }

    throw new AppError(reason);
  }

  rmSync(aside, { recursive: true, force: true });
}

/**
 * Runs something and tells the user if it cannot be done.
 * @param tools - Of this computer.
 * @param work - It.
 * @param failed - What to say of an error that nobody expects.
 * @returns The exit code.
 */
async function told(
  tools: AppTools,
  work: () => Promise<void>,
  failed: (reason: string) => string,
): Promise<number> {
  const home = homeOf(tools.env);
  try {
    await work();

    return 0;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const text = error instanceof AppError ? reason : failed(reason);
    tools.say(withoutHome({ text }, home).text);

    return 1;
  }
}

/**
 * Makes the app and puts it in its place.
 * @param tools - Of this computer.
 * @returns The exit code: 1 if it could not, and what was there is as it was.
 * @example process.exitCode = await installApp(tools)
 */
export async function installApp(tools: AppTools): Promise<number> {
  return told(
    tools,
    async () => {
      const arch = await assertAble(tools);
      const app = placeOf(tools);
      await assertFree(app, tools);
      const cache = cacheFolder(tools.env, "app");
      if (!isSafeCache(cache)) throw new AppError(messages.app.unsafeCache);
      deleteLeftovers(cache);

      const folder = mkdtempSync(join(cache, PREFIX));
      try {
        const built = await tools.build({ folder, arch });
        if ("problem" in built) throw new AppError(built.problem);
        if (!isOurs(built.app) || !(await tools.isSigned(built.app))) {
          throw new AppError(messages.app.badResult);
        }

        // NOTE: again, since it may have been opened while the new one was made.
        await assertFree(app, tools);
        replace(built.app, app, folder, tools);
      } finally {
        if (!isThere(join(folder, ASIDE))) {
          rmSync(folder, { recursive: true, force: true });
        }
      }

      const { installed } = messages.app;
      tools.say(installed(withoutHome({ app }, homeOf(tools.env)).app));
    },
    messages.app.failed,
  );
}

/**
 * Deletes the app and its data, and nothing else.
 * @param tools - Of this computer.
 * @returns The exit code: 1 if it could not. Without the app there is nothing wrong.
 * @example process.exitCode = await removeApp(tools)
 */
export async function removeApp(tools: AppTools): Promise<number> {
  return told(
    tools,
    async () => {
      const { onlyMac, removed, notInstalled } = messages.app;
      if (tools.platform !== "darwin") throw new AppError(onlyMac);
      const app = placeOf(tools);
      await assertFree(app, tools);
      const data = join(
        homeOf(tools.env),
        "Library",
        "Application Support",
        APP_ID,
      );

      const hadAny = isThere(app) || isThere(data);
      rmSync(app, { recursive: true, force: true });
      rmSync(data, { recursive: true, force: true });
      tools.say(hadAny ? removed : notInstalled);
    },
    messages.app.notRemoved,
  );
}
