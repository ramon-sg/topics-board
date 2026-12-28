/**
 * @file The copy of the program that the automatic start runs, in a folder of its own: the one
 * of npx or of a repo may go away. Each version has its folder, and `current` leads to one.
 */
import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { basename, join } from "node:path";
import { isObject } from "./json.js";
import { messages } from "./messages.js";
import { PackageError } from "./files.js";

/** What leads to the version in use. */
const CURRENT = "current";

/** How the folders that are being copied or thrown away begin. */
const PASSING = ".topics-board-";

/** What a version may be, since it names a folder. */
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/u;

/** What says the version of a package. */
const MANIFEST = "package.json";

/** The files without which it does not run, by their path in the package. */
const NEEDED = [MANIFEST, "bundle/cli.js", "bundle/web/index.html"];

/**
 * The version of the package in a folder.
 * @param folder - It.
 * @returns It; null if there is no topics-board there.
 * @example versionIn("/Users/ana/x/topics-board") // "0.1.0"
 */
export function versionIn(folder: string): string | null {
  try {
    const text = readFileSync(join(folder, MANIFEST), "utf8");
    const data: unknown = JSON.parse(text);
    if (!isObject(data) || data.name !== "topics-board") return null;

    return typeof data.version === "string" && VERSION.test(data.version)
      ? data.version
      : null;
  } catch {
    return null;
  }
}

/** The versions installed in a folder. */
export class Installed {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root;
  }

  /**
   * The program to run, by a path that is the same for every version.
   * @returns Its path.
   * @example installed.cli() // "/Users/ana/…/topics-board/current/bundle/cli.js"
   */
  cli(): string {
    return join(this.#root, CURRENT, "bundle", "cli.js");
  }

  /**
   * The version in use.
   * @returns It; null if there is none.
   * @example installed.version() // "0.1.0"
   */
  version(): string | null {
    return versionIn(join(this.#root, CURRENT));
  }

  /**
   * Copies a package beside the others, without using it yet.
   * @param source - Its folder.
   * @returns Its version.
   * @throws PackageError if it lacks something; Error if it cannot be copied.
   * @example installed.use(installed.add("/Users/ana/x/topics-board"))
   */
  add(source: string): string {
    const lacking = NEEDED.find((file) => !existsSync(join(source, file)));
    const version = versionIn(source);
    if (lacking !== undefined || version === null) {
      throw new PackageError(messages.service.incomplete(lacking ?? MANIFEST));
    }

    mkdirSync(this.#root, { recursive: true, mode: 0o700 });
    const copy = this.#passing();
    try {
      for (const part of [MANIFEST, "bundle"]) {
        cpSync(join(source, part), join(copy, part), { recursive: true });
      }

      const target = join(this.#root, version);
      if (existsSync(target)) renameSync(target, this.#passing());
      renameSync(copy, target);
    } finally {
      this.#clean();
    }

    return version;
  }

  /**
   * Makes a version the one in use, in one step, and removes all but it and the one before.
   * @param version - One that was added.
   */
  use(version: string): void {
    const current = join(this.#root, CURRENT);
    let before: string | null = null;
    try {
      before = basename(readlinkSync(current));
    } catch {
      // NOTE: there was none.
    }

    const link = this.#passing();
    symlinkSync(version, link);
    renameSync(link, current);
    if (before === version) return;
    for (const old of this.#versions()) {
      if (old !== version && old !== before) this.#remove(old);
    }
  }

  /** Removes every version, and the folder if nothing else is in it. */
  removeAll(): void {
    if (!existsSync(this.#root)) return;
    this.#remove(CURRENT);
    for (const version of this.#versions()) this.#remove(version);
    this.#clean();
    if (readdirSync(this.#root).length === 0) rmdirSync(this.#root);
  }

  /**
   * The versions there are.
   * @returns Their folders, only those that hold this package.
   */
  #versions(): string[] {
    return readdirSync(this.#root).filter(
      (name) =>
        VERSION.test(name) && versionIn(join(this.#root, name)) !== null,
    );
  }

  /**
   * A name for something that is being copied or thrown away.
   * @returns Its path.
   */
  #passing(): string {
    return join(this.#root, `${PASSING}${randomUUID()}`);
  }

  /** Removes what was being copied or thrown away, also by a run that was cut. */
  #clean(): void {
    for (const name of readdirSync(this.#root)) {
      if (name.startsWith(PASSING)) this.#remove(name);
    }
  }

  /**
   * Removes something of the folder.
   * @param name - It.
   */
  #remove(name: string): void {
    rmSync(join(this.#root, name), { recursive: true, force: true });
  }
}
