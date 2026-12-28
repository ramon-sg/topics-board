/**
 * @file Talks with the panel: asks it for things and keeps its notices open. Losing it is
 * normal here: the phone sleeps, the Mac too.
 */
import type { PageState } from "./state.js";
import { texts } from "./texts.js";

/** What the panel answered, or that it did not. */
export type Answer =
  | { reached: false }
  | { reached: true; status: number; data: Record<string, unknown> };

/** How long is waited for a read. */
const READ_MS = 15_000;

/** The same while nothing was read yet: the panel is reading every repo. */
const FIRST_READ_MS = 180_000;

/** How long is waited to know if the panel is there. */
const BEAT_MS = 8000;

/** How often that is asked while someone looks. */
const BEAT_EVERY_MS = 30_000;

/** How long is waited before trying again: twice as long each time, up to the longest. */
const FIRST_DELAY_MS = 1000;
const LONGEST_DELAY_MS = 30_000;

/** How soon the focus does not ask again for what was just read. */
const FRESH_MS = 5000;

/** How many times an action is sent if the connection is cut, and how long between. */
const TRIES = 5;
const TRY_AGAIN_MS = 2000;

/**
 * Waits.
 * @param ms - How long.
 * @returns When it is over.
 */
async function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Whether something is an object with names.
 * @param value - Anything.
 * @returns True if so.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Asks the panel for something.
 * @param path - Its address.
 * @param options - Of `fetch`.
 * @returns What it answered.
 */
async function ask(path: string, options: RequestInit): Promise<Answer> {
  try {
    const response = await fetch(path, { cache: "no-store", ...options });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }

    return {
      reached: true,
      status: response.status,
      data: isRecord(data) ? data : { error: texts.results.odd },
    };
  } catch {
    return { reached: false };
  }
}

/**
 * Reads something from the panel.
 * @param path - Its address.
 * @param ms - How long to wait; what depends on GitHub takes longer.
 * @returns What it answered.
 * @example await read("/api/board")
 */
export async function read(path: string, ms = READ_MS): Promise<Answer> {
  return ask(path, { signal: AbortSignal.timeout(ms) });
}

/**
 * Asks the panel to do something.
 * @param path - Its address.
 * @param body - With what.
 * @returns What it answered. It may take minutes.
 * @example await write("/api/config", { slots: 4 })
 */
export async function write(path: string, body: object = {}): Promise<Answer> {
  return ask(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Asks the panel to do something with a topic. If the connection is cut it is asked again:
 * the panel joins it to the one that goes on.
 * @param path - Its address.
 * @returns What it answered.
 */
export async function act(path: string): Promise<Answer> {
  for (let left = TRIES - 1; ; left -= 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try waits for the one before
    const answer = await write(path);
    if (answer.reached || left === 0) return answer;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try waits for the one before
    await wait(TRY_AGAIN_MS);
  }
}

/** What happens with the connection. */
export interface LiveEvents {
  /** Something was read. */
  board: (board: PageState) => void;
  /** The panel answered. */
  found: () => void;
  /** It did not answer, or answered that it could not read; the text says why. */
  lost: (reason: string | null) => void;
}

/** The connection with the panel. */
export class Live {
  readonly #events: LiveEvents;

  #source: EventSource | null = null;

  #retry: ReturnType<typeof setTimeout> | undefined;

  #failures = 0;

  /** When something was last asked for or came. */
  #readAt = 0;

  #hasRead = false;

  #hiddenAt: number | null = null;

  constructor(events: LiveEvents) {
    this.#events = events;
  }

  /**
   * Starts to listen, and to look again when the page is seen.
   */
  start(): void {
    this.#open();
    void this.look();
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.#hiddenAt = Date.now();
      else this.#wake();
    });

    addEventListener("online", () => this.#reopen());
    addEventListener("pageshow", (event) => {
      if (event.persisted) this.#reopen();
    });

    addEventListener("focus", () => {
      if (Date.now() - this.#readAt > FRESH_MS) void this.look();
    });

    setInterval(() => {
      if (!document.hidden) void this.#beat();
    }, BEAT_EVERY_MS);
  }

  /**
   * Reads the board now.
   */
  async look(): Promise<void> {
    this.#readAt = Date.now();
    const answer = await read(
      "/api/board",
      this.#hasRead ? READ_MS : FIRST_READ_MS,
    );

    if (!answer.reached) this.#lose(null);
    else if (Array.isArray(answer.data.cards)) {
      this.#show(answer.data as unknown as PageState);
    } else {
      const { error } = answer.data;
      this.#lose(typeof error === "string" ? error : texts.results.odd);
    }

    if (this.#source === null) this.#retryLater();
  }

  /**
   * Gives what was read.
   * @param board - It.
   */
  #show(board: PageState): void {
    this.#hasRead = true;
    this.#events.board(board);
    this.#events.found();
  }

  /** Opens the notices again and reads: those of before may be dead without telling. */
  #reopen(): void {
    this.#failures = 0;
    this.#open();
    void this.look();
  }

  /** The page is seen again. */
  #wake(): void {
    const away = Date.now() - (this.#hiddenAt ?? 0);
    if (this.#source === null || away > BEAT_EVERY_MS) this.#reopen();
    else void this.look();
  }

  /** Listens to the notices. */
  #open(): void {
    clearTimeout(this.#retry);
    this.#source?.close();
    const source = new EventSource("/api/events");
    this.#source = source;
    source.addEventListener("board", (event: MessageEvent<string>) => {
      this.#failures = 0;
      this.#readAt = Date.now();
      this.#show(JSON.parse(event.data) as PageState);
    });

    source.addEventListener("error", () => {
      source.close();
      if (this.#source !== source) return;
      this.#source = null;
      void this.look();
    });
  }

  /** Asks if the panel is there: a connection may die without telling. */
  async #beat(): Promise<void> {
    const answer = await read("/api/health", BEAT_MS);
    if (answer.reached) {
      if (this.#source !== null) this.#events.found();
    } else this.#lose(null);
  }

  /**
   * Tells that the panel is not there, and looks for it again.
   * @param reason - What it said, if it did.
   */
  #lose(reason: string | null): void {
    this.#events.lost(reason);
    if (reason !== null && this.#source !== null) return;
    this.#source?.close();
    this.#source = null;
    this.#retryLater();
  }

  /** Listens again after a while, longer each time. */
  #retryLater(): void {
    clearTimeout(this.#retry);
    const delay = Math.min(
      FIRST_DELAY_MS * 2 ** this.#failures,
      LONGEST_DELAY_MS,
    );

    this.#failures += 1;
    this.#retry = setTimeout(() => {
      this.#open();
      void this.look();
    }, delay);
  }
}
