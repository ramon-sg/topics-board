/**
 * @file The copy of the program that the automatic start runs, in a folder of its own: the one
 * of npx or of a repo may go away. Each version has its folder, and `current` leads to one.
 */
import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isObject } from "./json.js";
import { alive } from "./lock.js";
import { messages } from "./messages.js";
import { PackageError } from "./files.js";

/** What leads to the version in use. */
const CURRENT = "current";

/** How the folders that are being copied or thrown away begin. */
const PASSING = ".topics-board-";

/** The LaunchAgent as it was written with a version, to know if someone edited it. */
const WRITTEN = "launch-agent.plist";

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

/** A package that was copied and is not in use yet. */
export interface Copy {
  version: string;
  folder: string;
}

/** A version that was just put in use. */
export interface Placed {
  /** Leaves it, and removes all but it and the one before. */
  keep: () => void;
  /** Leaves everything as it was. */
  undo: () => void;
}

/** The versions installed in a folder. Only one run at a time may change them. */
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
    return this.#target() === null
      ? null
      : versionIn(join(this.#root, CURRENT));
  }

  /**
   * The LaunchAgent that was written with the version in use.
   * @returns Its text; null if it is not known.
   * @example installed.written() === readFileSync(plist, "utf8")
   */
  written(): string | null {
    try {
      return readFileSync(join(this.#root, CURRENT, WRITTEN), "utf8");
    } catch {
      return null;
    }
  }

  /**
   * What is in the way of a version and was not put there by this program.
   * @param version - The one to install.
   * @returns Its path; null if there is nothing.
   * @example installed.stranger("0.2.0") // null
   */
  stranger(version: string): string | null {
    if (this.#has(CURRENT) && this.#target() === null) {
      return join(this.#root, CURRENT);
    }

    const folder = join(this.#root, version);

    return this.#has(version) && versionIn(folder) === null ? folder : null;
  }

  /**
   * Copies a package beside the others, without using it yet.
   * @param source - Its folder.
   * @param plist - The LaunchAgent that goes with it.
   * @returns The copy, to place it or discard it.
   * @throws PackageError if it lacks something; Error if it cannot be copied.
   * @example installed.place(installed.stage("/Users/ana/x/topics-board", plist))
   */
  stage(source: string, plist = ""): Copy {
    const lacking = NEEDED.find((file) => !existsSync(join(source, file)));
    const version = versionIn(source);
    if (lacking !== undefined || version === null) {
      throw new PackageError(messages.service.incomplete(lacking ?? MANIFEST));
    }

    mkdirSync(this.#root, { recursive: true, mode: 0o700 });
    const copy = { version, folder: this.#passing() };
    try {
      for (const part of [MANIFEST, "bundle"]) {
        cpSync(join(source, part), join(copy.folder, part), {
          recursive: true,
        });
      }

      writeFileSync(join(copy.folder, WRITTEN), plist);
    } catch (error) {
      this.discard(copy);
      throw error;
    }

    return copy;
  }

  /**
   * Removes a copy that will not be used.
   * @param copy - It.
   * @example installed.discard(copy)
   */
  discard(copy: Copy): void {
    rmSync(copy.folder, { recursive: true, force: true });
    this.#removeIfEmpty();
  }

  /**
   * Makes a copy the version in use. The one that was there stays aside until it is kept.
   * @param copy - It.
   * @returns How to keep it or go back.
   * @throws Error if it cannot; everything is then as it was.
   * @example installed.place(copy).keep()
   */
  place(copy: Copy): Placed {
    const { version, folder } = copy;
    const target = join(this.#root, version);
    const before = this.#target();
    const aside = existsSync(target) ? this.#passing() : null;
    if (aside !== null) renameSync(target, aside);

    /** Puts back the version that was there. */
    const undo = (): void => {
      if (before === null) this.#remove(CURRENT);
      else this.#point(before);
      rmSync(target, { recursive: true, force: true });
      if (aside !== null) renameSync(aside, target);
      this.#removeIfEmpty();
    };

    try {
      renameSync(folder, target);
      this.#point(version);
    } catch (error) {
      undo();
      throw error;
    }

    return {
      undo,
      keep: () => {
        if (aside !== null) rmSync(aside, { recursive: true, force: true });
        this.#clean();
        if (before === version) return;
        for (const old of this.#versions()) {
          if (old !== version && old !== before) this.#remove(old);
        }
      },
    };
  }

  /** Removes every version, and the folder if nothing else is in it. */
  removeAll(): void {
    if (!existsSync(this.#root)) return;
    if (this.#target() !== null) this.#remove(CURRENT);
    for (const version of this.#versions()) this.#remove(version);
    this.#clean();
    this.#removeIfEmpty();
  }

  /**
   * Whether there is something with a name in the folder, even a link that leads nowhere.
   * @param name - It.
   * @returns True if so.
   */
  #has(name: string): boolean {
    const found = lstatSync(join(this.#root, name), { throwIfNoEntry: false });

    return found !== undefined;
  }

  /**
   * The version `current` leads to.
   * @returns It; null if there is no `current`, or it is not a link to a version of here.
   */
  #target(): string | null {
    let version: string;
    try {
      version = readlinkSync(join(this.#root, CURRENT));
    } catch {
      return null;
    }

    if (!VERSION.test(version)) return null;
    const isOwn =
      !this.#has(version) || versionIn(join(this.#root, version)) !== null;

    return isOwn ? version : null;
  }

  /**
   * Makes `current` lead to a version, in one step.
   * @param version - It.
   */
  #point(version: string): void {
    const link = this.#passing();
    symlinkSync(version, link);
    renameSync(link, join(this.#root, CURRENT));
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
   * @returns Its path, which says whose it is.
   */
  #passing(): string {
    return join(this.#root, `${PASSING}${process.pid}-${randomUUID()}`);
  }

  /** Removes what this run, or one that was cut, was copying or throwing away. */
  #clean(): void {
    for (const name of readdirSync(this.#root)) {
      if (!name.startsWith(PASSING)) continue;
      const pid = Number.parseInt(name.slice(PASSING.length), 10);
      if (pid === process.pid || !alive(pid)) this.#remove(name);
    }
  }

  /** Removes the folder if it is empty. A link to another place is of the user. */
  #removeIfEmpty(): void {
    const isFolder = lstatSync(this.#root, { throwIfNoEntry: false });
    if (!isFolder?.isDirectory()) return;
    if (readdirSync(this.#root).length === 0) rmdirSync(this.#root);
  }

  /**
   * Removes something of the folder.
   * @param name - It.
   */
  #remove(name: string): void {
    rmSync(join(this.#root, name), { recursive: true, force: true });
  }
}
