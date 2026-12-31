/**
 * @file `topics-board app`: puts the Mac app in `~/Applications` and takes it away. It is made
 * whole in a folder of the panel and only then changes places with the one that was there. An
 * app with that name that is not ours is never touched.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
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
  /** The disk of a folder, and how many bytes are free there. */
  disk: (folder: string) => { id: number; free: number };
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
function placeOf(tools: Pick<AppTools, "env">): string {
  return join(homeOf(tools.env), "Applications", `${APP_NAME}.app`);
}

/**
 * The app of this computer.
 * @param env - It says where the home is.
 * @returns Its path; null if it is not installed.
 * @example installedApp(process.env) // "/Users/ana/Applications/Topics Board.app"
 */
export function installedApp(env: NodeJS.ProcessEnv): string | null {
  const app = placeOf({ env });

  return isOurs(app) ? app : null;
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
  // NOTE: with a link on the way, it is listed by the path it was opened with or by its real one.
  const places = [app, realpathSync(app)];
  const programs = await tools.programs();
  if (
    programs.some((program) =>
      places.some((place) => program.startsWith(`${place}/`)),
    )
  ) {
    throw new AppError(messages.app.open);
  }
}

/**
 * Makes sure that this is a Mac.
 * @param tools - Of this computer.
 * @throws AppError if not.
 */
function assertMac(tools: AppTools): void {
  if (tools.platform !== "darwin") throw new AppError(messages.app.onlyMac);
}

/**
 * Makes sure that the app can be made here.
 * @param app - Where it goes.
 * @param cache - Where it is made.
 * @param tools - Of this computer.
 * @returns For which processor.
 * @throws AppError if it cannot, saying why.
 */
async function assertAble(
  app: string,
  cache: string,
  tools: AppTools,
): Promise<MacArch> {
  const { oldSystem, badArch, noSpace, otherDisk, offline } = messages.app;
  if (Number.parseInt(tools.release, 10) < OLDEST.darwin) {
    throw new AppError(oldSystem(OLDEST.macos));
  }

  const arch = await tools.arch();
  if (arch === null) throw new AppError(badArch);
  const folder = dirname(app);
  const { id, free } = tools.disk(cache);
  if (id !== tools.disk(existsSync(folder) ? folder : dirname(folder)).id) {
    throw new AppError(otherDisk);
  }

  if (free < NEEDED_GB * GB) throw new AppError(noSpace(NEEDED_GB));
  if (!(await tools.isOnline())) throw new AppError(offline);

  return arch;
}

/**
 * Deletes a folder of a build if it can. What stays is looked at again the next time.
 * @param folder - It.
 */
function discard(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // NOTE: something in it does not let itself be deleted. The app is well without that.
  }
}

/**
 * Cleans what builds that were interrupted left. If one was cut between taking the older app
 * away and putting the new one, the older one goes back.
 * @param app - The place of the app.
 * @param cache - The folder with the builds.
 * @param tools - Of this computer.
 */
async function recover(
  app: string,
  cache: string,
  tools: AppTools,
): Promise<void> {
  const builds = readdirSync(cache).filter((name) => name.startsWith(PREFIX));
  const kept = builds.filter((name) => isThere(join(cache, name, ASIDE)));
  for (const name of builds) {
    const age = Date.now() - lstatSync(join(cache, name)).mtimeMs;
    if (!kept.includes(name) && age > LEFTOVER_MS) discard(join(cache, name));
  }

  const older = kept.find((name) => isOurs(join(cache, name, ASIDE)));
  if (
    !isThere(app) &&
    older !== undefined &&
    (await tools.isSigned(join(cache, older, ASIDE)))
  ) {
    mkdirSync(dirname(app), { recursive: true });
    tools.rename(join(cache, older, ASIDE), app);
    discard(join(cache, older));
  }

  if (kept.length > 0 && isOurs(app) && (await tools.isSigned(app))) {
    for (const name of kept) discard(join(cache, name));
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
      assertMac(tools);
      const app = placeOf(tools);
      const cache = cacheFolder(tools.env, "app");
      if (!isSafeCache(cache)) throw new AppError(messages.app.unsafeCache);
      await recover(app, cache, tools);
      await assertFree(app, tools);
      const arch = await assertAble(app, cache, tools);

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
        // NOTE: without an app in its place, the older one is only here.
        if (isThere(app) || !isThere(join(folder, ASIDE))) discard(folder);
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
      const { removed, notInstalled } = messages.app;
      assertMac(tools);
      const app = placeOf(tools);
      const cache = cacheFolder(tools.env, "app");
      if (existsSync(cache) && isSafeCache(cache)) {
        await recover(app, cache, tools);
      }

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
