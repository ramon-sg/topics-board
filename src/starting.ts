/** @file The topics being opened: from the press of the button until something of it shows. */
import type { Card } from "./board.js";

/** How long one may take to show. */
const LIMIT_MS = 600_000;

/** One being opened. */
interface Opening {
  at: number;
  /** One that is resumed had its PR before, so only its session shows. */
  kind: "start" | "resume";
}

/** Keeps them in memory, in the order they came. */
export class Starting {
  readonly #openings = new Map<string, Opening>();

  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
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

    return true;
  }

  /**
   * Lets a topic go: it was not opened.
   * @param key - Its key.
   * @example starting.end("acme/widgets:list")
   */
  end(key: string): void {
    this.#openings.delete(key);
  }

  /**
   * Lets go those that already show: by their session or, if they were started, by an open PR.
   * A merged one may be from before. To be called with each new reading.
   * @param cards - Those of the board.
   * @example starting.settle(buildBoard(read).cards)
   */
  settle(cards: ReadonlyArray<Pick<Card, "key" | "prs" | "session">>): void {
    for (const { key, prs, session } of cards) {
      const kind = this.#openings.get(key)?.kind;
      if (
        session !== null ||
        (kind === "start" && prs.some(({ state }) => state === "OPEN"))
      ) {
        this.#openings.delete(key);
      }
    }
  }
}
