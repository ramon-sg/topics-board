/**
 * @file The topics being opened: from the press of the button until something of it shows.
 * They are also kept in a file, so a panel that starts again meanwhile does not offer to open
 * them twice.
 */
import type { Card } from "./board.js";
import { isObject } from "./json.js";
import { readKept, writeKept } from "./kept-file.js";

/** How long one may take to show. */
const LIMIT_MS = 600_000;

/** One being opened. */
interface Opening {
  at: number;
  /** One that is resumed had its PR before, so only its session shows. */
  kind: "start" | "resume";
}

/** Where they are kept while the panel does not run. Neither throws. */
export interface StartsKeeper {
  /** Gives what was written, whatever it is now. */
  read: () => unknown;
  write: (openings: ReadonlyArray<[string, Opening]>) => void;
}

/**
 * The file of a panel, beside the rest of what it keeps in the cache.
 * @param env - It says where the cache is.
 * @param port - The one of the panel: another one, open for a while, has its own.
 * @returns How to read and write it.
 * @example new Starting(Date.now, keptStarts(process.env, 4790))
 */
export function keptStarts(env: NodeJS.ProcessEnv, port: number): StartsKeeper {
  const name = `${port}.json`;

  return {
    read: () => readKept(env, "starts", name),
    write: (openings) => {
      // NOTE: if it cannot be written, they are only in memory.
      writeKept(env, "starts", name, openings);
    },
  };
}

/**
 * Whether something read from the file is one of them.
 * @param entry - It.
 * @param now - The time.
 * @returns False too if it is from later than now: the clock was changed.
 */
function isEntry(entry: unknown, now: number): entry is [string, Opening] {
  if (!Array.isArray(entry)) return false;
  const [key, opening] = entry as unknown[];
  if (typeof key !== "string" || !isObject(opening)) return false;
  const { at, kind } = opening;

  return (
    typeof at === "number" &&
    at <= now &&
    (kind === "start" || kind === "resume")
  );
}

/** Keeps them, in the order they came. */
export class Starting {
  readonly #openings: Map<string, Opening>;

  readonly #keeper: StartsKeeper | null;

  readonly #now: () => number;

  constructor(
    now: () => number = Date.now,
    keeper: StartsKeeper | null = null,
  ) {
    this.#now = now;
    this.#keeper = keeper;
    const kept = keeper?.read();
    const entries: unknown[] = Array.isArray(kept) ? kept : [];
    this.#openings = new Map(entries.filter((one) => isEntry(one, now())));
  }

  /**
   * Those being opened now, for the board.
   * @returns Their keys, the first one first.
   * @example buildBoard({ ...read, starting: starting.keys() })
   */
  keys(): ReadonlySet<string> {
    for (const [key, { at }] of this.#openings) {
      if (this.#now() - at >= LIMIT_MS) this.#openings.delete(key);
    }

    return new Set(this.#openings.keys());
  }

  /**
   * Those that came before one: of two that want the last slot, only the first gets it.
   * @param key - The one.
   * @returns Their keys.
   * @example starting.before("acme/widgets:list").size
   */
  before(key: string): ReadonlySet<string> {
    const keys = [...this.keys()];

    return new Set(keys.slice(0, keys.indexOf(key)));
  }

  /**
   * Takes a topic to open it.
   * @param key - Its key.
   * @param kind - Whether it starts or is resumed.
   * @returns False if it is already being opened.
   * @example starting.begin("acme/widgets:list", "start") // true
   */
  begin(key: string, kind: Opening["kind"]): boolean {
    if (this.keys().has(key)) return false;
    this.#openings.set(key, { at: this.#now(), kind });
    this.#save();

    return true;
  }

  /**
   * Lets a topic go: it was not opened.
   * @param key - Its key.
   * @example starting.end("acme/widgets:list")
   */
  end(key: string): void {
    if (this.#openings.delete(key)) this.#save();
  }

  /**
   * Lets go those that already show: by their session or, if they were started, by an open PR.
   * A merged one may be from before. To be called with each new reading.
   * @param cards - Those of the board.
   * @example starting.settle(buildBoard(read).cards)
   */
  settle(cards: ReadonlyArray<Pick<Card, "key" | "prs" | "session">>): void {
    const { size } = this.#openings;
    for (const { key, prs, session } of cards) {
      const kind = this.#openings.get(key)?.kind;
      if (
        session !== null ||
        (kind === "start" && prs.some(({ state }) => state === "OPEN"))
      ) {
        this.#openings.delete(key);
      }
    }

    if (this.#openings.size !== size) this.#save();
  }

  /** Writes them down. */
  #save(): void {
    this.#keeper?.write([...this.#openings]);
  }
}
