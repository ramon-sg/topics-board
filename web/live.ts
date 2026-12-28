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

/** How long an action is sent again if the connection is cut, and how often. */
const INSIST_MS = 60_000;
const TRY_AGAIN_MS = 2000;

/** How long the page is hidden before it lets go of the panel: each one that listens makes it read. */
const REST_AFTER_MS = 60_000;

/** How long the notices may say nothing before they are taken for dead. */
const SILENCE_MS = 60_000;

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
 * @returns What it answered. What is not of the panel, as the error of a proxy, does not count.
 */
async function ask(path: string, options: RequestInit): Promise<Answer> {
  try {
    const response = await fetch(path, { cache: "no-store", ...options });
    const data: unknown = JSON.parse(await response.text());

    return isRecord(data)
      ? { reached: true, status: response.status, data }
      : { reached: false };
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
 * the panel joins it to the one that goes on. After a minute it is not, nor when a phone that
 * slept wakes up: the person may no longer want it.
 * @param path - Its address.
 * @returns What it answered.
 */
export async function act(path: string): Promise<Answer> {
  const startedAt = Date.now();
  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try waits for the one before
    const answer = await write(path);
    if (answer.reached) return answer;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try waits for the one before
    await wait(TRY_AGAIN_MS);
    if (Date.now() - startedAt > INSIST_MS) return answer;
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

  /** When the notices last said something. */
  #heardAt = 0;

  /** The number of the last thing that was read or asked for: a failure of before is old. */
  #turn = 0;

  /** Whether the panel said why it could not read: only a board clears that. */
  #hasReason = false;

  #hiddenAt: number | null = null;

  #rest: ReturnType<typeof setTimeout> | undefined;

  /** Whether it let go of the panel because nobody looks. */
  #isResting = false;

  constructor(events: LiveEvents) {
    this.#events = events;
  }

  /**
   * Starts to listen, and to look again when the page is seen.
   */
  start(): void {
    this.#open();
    void this.look();
    if (document.hidden) this.#hide();
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.#hide();
      else this.#wake();
    });

    addEventListener("online", () => this.#reopen());
    addEventListener("pageshow", (event) => {
      if (event.persisted || this.#isResting) this.#reopen();
    });

    addEventListener("focus", () => {
      if (this.#isResting) this.#reopen();
      else if (Date.now() - this.#readAt > FRESH_MS) void this.look();
    });

    setInterval(() => {
      if (document.hidden) return;
      const silence = Date.now() - this.#heardAt;
      const isDead = this.#source !== null && silence >= SILENCE_MS;
      if (isDead || this.#isResting) this.#reopen();
      else void this.#beat();
    }, BEAT_EVERY_MS);
  }

  /**
   * Reads the board now.
   */
  async look(): Promise<void> {
    this.#readAt = Date.now();
    this.#turn += 1;
    const turn = this.#turn;
    const answer = await read(
      "/api/board",
      this.#hasRead ? READ_MS : FIRST_READ_MS,
    );

    if (answer.reached && Array.isArray(answer.data.cards)) {
      this.#show(answer.data as unknown as PageState);
      if (this.#source === null) this.#retryLater();
    } else if (turn === this.#turn && !this.#isResting) {
      this.#lose(answer.reached ? answer.data.error : null);
    }
  }

  /**
   * Gives what was read.
   * @param board - It.
   */
  #show(board: PageState): void {
    this.#hasRead = true;
    this.#hasReason = false;
    this.#events.board(board);
    this.#events.found();
  }

  /**
   * Opens the notices again and reads: those of before may be dead without telling. A page that
   * rests does it only if it is seen, which `visibilitychange` may not have told.
   */
  #reopen(): void {
    if (this.#isResting && document.hidden) return;
    this.#isResting = false;
    this.#hiddenAt = Date.now();
    this.#failures = 0;
    this.#open();
    void this.look();
  }

  /** Nobody sees the page. After a while it stops listening, and says nothing of it. */
  #hide(): void {
    this.#hiddenAt = Date.now();
    clearTimeout(this.#rest);
    this.#rest = setTimeout(() => {
      if (!document.hidden) return;
      this.#isResting = true;
      clearTimeout(this.#retry);
      this.#source?.close();
      this.#source = null;
    }, REST_AFTER_MS);
  }

  /** The page is seen again. */
  #wake(): void {
    clearTimeout(this.#rest);
    this.#isResting = false;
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
    this.#heardAt = Date.now();
    source.addEventListener("beat", () => this.#heard());
    source.addEventListener("board", (event: MessageEvent<string>) => {
      this.#heard();
      this.#readAt = Date.now();
      this.#turn += 1;
      this.#show(JSON.parse(event.data) as PageState);
    });

    source.addEventListener("error", () => {
      source.close();
      if (this.#source !== source) return;
      this.#source = null;
      void this.look();
    });
  }

  /** The notices are alive. */
  #heard(): void {
    this.#heardAt = Date.now();
    if (!this.#hasReason) this.#failures = 0;
  }

  /** Asks if the panel is there: a connection may die without telling. */
  async #beat(): Promise<void> {
    const turn = this.#turn;
    const askedAt = Date.now();
    const answer = await read("/api/health", BEAT_MS);
    if (answer.reached) {
      if (this.#source !== null && !this.#hasReason) this.#events.found();
    } else if (turn === this.#turn && this.#heardAt < askedAt) this.#lose(null);
  }

  /**
   * Tells that there is nothing new to show, and looks for it again.
   * @param reason - What the panel said; null if it did not answer.
   */
  #lose(reason: unknown): void {
    this.#hasReason = reason !== null;
    if (reason === null) {
      this.#source?.close();
      this.#source = null;
      this.#events.lost(null);
    } else {
      const { odd } = texts.results;
      this.#events.lost(typeof reason === "string" ? reason : odd);
    }

    this.#retryLater();
  }

  /** Reads again after a while, longer each time, and listens again if it was cut. */
  #retryLater(): void {
    clearTimeout(this.#retry);
    if (this.#isResting) return;
    const delay = Math.min(
      FIRST_DELAY_MS * 2 ** this.#failures,
      LONGEST_DELAY_MS,
    );

    this.#failures += 1;
    this.#retry = setTimeout(() => {
      if (this.#source === null) this.#open();
      void this.look();
    }, delay);
  }
}
