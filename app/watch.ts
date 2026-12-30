/**
 * @file Follows the panel: whether it answers and how many topics wait for the person. It
 * listens to the notices, as the page does, but quietly: with the window hidden the server
 * reads little. A `GET /api/board` would make it read GitHub each time.
 */
import { get, type IncomingMessage } from "node:http";
import type { Trouble } from "./offline.js";

/** How many topics of a repo wait for the person. */
export interface Waiting {
  repo: string;
  count: number;
}

/** What happens with the panel. */
export interface WatchEvents {
  /** It answers, in that port. */
  up: (port: number) => void;
  /** It does not. Told again on each try. */
  down: (trouble: Trouble) => void;
  /**
   * How many topics wait for the person in each repo, in the order of the settings, and the
   * repo the panel was last opened from.
   */
  waiting: (all: Waiting[], current: string | null) => void;
}

/** How long things are waited for, in milliseconds. */
export interface WatchTimes {
  /** Between two tries. */
  retryMs: number;
  /** For an answer. */
  askMs: number;
  /** Without a notice, before the connection counts as dead. */
  silenceMs: number;
  /** Before listening again if the panel does not let. */
  busyMs: number;
}

const TIMES: WatchTimes = {
  retryMs: 2000,
  askMs: 5000,
  silenceMs: 70_000,
  busyMs: 30_000,
};

/** What goes before the data of a notice. */
const DATA = "data: ";

const ADDRESS = "127.0.0.1";

/** What the panel calls itself. */
const NAME = "topics-board";

const OK = 200;

/** The most of an answer that is read. */
const MAX_LENGTH = 16_000_000;

/** How many tries fail before a panel that did answer counts as down: it may be restarting. */
const PATIENCE = 4;

/**
 * Counts the topics that wait for the person.
 * @param text - The board, as it came.
 * @returns How many in each repo, and the one the panel was opened from; null if it is not a
 *   board.
 */
function waitingIn(
  text: string,
): { waiting: Waiting[]; current: string | null } | null {
  try {
    const { cards, names, current } = JSON.parse(text) as Record<
      string,
      unknown
    >;

    if (!Array.isArray(cards) || !Array.isArray(names)) return null;
    const yours = cards.filter(
      (card: { section?: unknown } | null) => card?.section === "yours",
    ) as Array<{ mainRepo?: unknown }>;

    const waiting = names.map((repo: string) => ({
      repo,
      count: yours.filter(({ mainRepo }) => mainRepo === repo).length,
    }));

    return { waiting, current: typeof current === "string" ? current : null };
  } catch {
    return null;
  }
}

/**
 * The data of a notice with the board.
 * @param notice - Its lines.
 * @returns Null if it is of something else.
 */
function boardOf(notice: string): string | null {
  const lines = notice.split("\n");
  if (!lines.includes("event: board")) return null;

  return (
    lines.find((line) => line.startsWith(DATA))?.slice(DATA.length) ?? null
  );
}

/** Follows the panel until it is stopped. */
export class Watch {
  readonly #port: () => number;

  readonly #events: WatchEvents;

  readonly #times: WatchTimes;

  #timer: NodeJS.Timeout | undefined;

  /** Changes each time it starts to look: what comes from before is old. */
  #turn = 0;

  #cut: (() => void) | null = null;

  #misses = 0;

  #isUp = false;

  /**
   * Prepares it.
   * @param port - Reads the port from the settings; it may throw, with a text for the user.
   * @param events - What to do with what happens.
   * @param times - How long to wait.
   */
  constructor(
    port: () => number,
    events: WatchEvents,
    times: WatchTimes = TIMES,
  ) {
    this.#port = port;
    this.#events = events;
    this.#times = times;
  }

  /**
   * Looks for the panel from the start, whatever was known of it.
   * @param delayMs - After how long.
   */
  start(delayMs = 0): void {
    this.stop();
    this.#isUp = false;
    this.#misses = 0;
    this.#lookLater(delayMs);
  }

  /** Lets go of the panel and of any try to come. */
  stop(): void {
    this.#turn += 1;
    clearTimeout(this.#timer);
    this.#cut?.();
    this.#cut = null;
  }

  /** Asks if the panel is there and, if so, listens to it. */
  async #look(): Promise<void> {
    this.stop();
    const turn = this.#turn;
    let port: number;
    try {
      port = this.#port();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.#miss({ why: "settings", text });

      return;
    }

    const found = await this.#ask(port);
    if (turn !== this.#turn) return;
    if (found !== "panel") {
      this.#miss({ why: found });

      return;
    }

    this.#misses = 0;
    this.#isUp = true;
    this.#events.up(port);
    this.#listen(port);
  }

  /**
   * Looks again later.
   * @param ms - When.
   */
  #lookLater(ms: number): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.#look(), ms);
  }

  /**
   * Counts a try that failed and tries again later.
   * @param trouble - Why.
   */
  #miss(trouble: Trouble): void {
    this.#misses += 1;
    if (!this.#isUp || this.#misses >= PATIENCE) {
      this.#isUp = false;
      this.#events.down(trouble);
    }

    this.#lookLater(this.#times.retryMs);
  }

  /**
   * Who answers in a port. It makes the panel read nothing.
   * @param port - It.
   * @returns `other` if something that is not the panel does.
   */
  async #ask(port: number): Promise<"panel" | "down" | "other"> {
    try {
      const response = await fetch(`http://${ADDRESS}:${port}/api/health`, {
        redirect: "error",
        signal: AbortSignal.timeout(this.#times.askMs),
      });

      const text = await response.text();
      try {
        const { ok, name } = JSON.parse(text) as Record<string, unknown>;

        return ok === true && name === NAME ? "panel" : "other";
      } catch {
        return "other";
      }
    } catch {
      return "down";
    }
  }

  /**
   * Listens to the notices until they end.
   * @param port - Where.
   */
  #listen(port: number): void {
    const turn = this.#turn;
    const { retryMs, silenceMs, busyMs } = this.#times;

    /**
     * Looks again, only once for each connection.
     * @param ms - When.
     */
    const end = (ms: number): void => {
      if (turn !== this.#turn) return;
      this.stop();
      this.#lookLater(ms);
    };

    const request = get(
      {
        host: ADDRESS,
        port,
        path: "/api/events?quiet=1",
        agent: false,
        timeout: silenceMs,
      },
      (response) => {
        const type = response.headers["content-type"] ?? "";
        response.on("error", () => end(retryMs));
        response.on("close", () => end(retryMs));
        if (
          response.statusCode === OK &&
          type.startsWith("text/event-stream")
        ) {
          this.#read(response, turn);
        } else {
          // NOTE: nobody tells how many wait now, and an old number would be wrong.
          this.#events.waiting([], null);
          end(busyMs);
        }
      },
    );

    request.on("timeout", () => request.destroy());
    request.on("error", () => end(retryMs));
    this.#cut = () => request.destroy();
  }

  /**
   * Reads the notices as they come.
   * @param response - Where from.
   * @param turn - The one it is of.
   */
  #read(response: IncomingMessage, turn: number): void {
    let pending = "";
    response.setEncoding("utf8");
    response.on("data", (chunk: string) => {
      if (turn !== this.#turn) return;
      const notices = (pending + chunk).split("\n\n");
      pending = notices.pop() ?? "";
      if (pending.length > MAX_LENGTH) response.destroy();
      const board = notices.map(boardOf).findLast((one) => one !== null);
      const all = board === undefined ? null : waitingIn(board ?? "");
      if (all !== null) this.#events.waiting(all.waiting, all.current);
    });
  }
}
