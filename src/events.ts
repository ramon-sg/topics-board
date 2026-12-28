/**
 * @file The live notices: each open page gets the state when it changes. Only while there is
 * one is anything read by itself, and little while those that listen do it quietly: the app of
 * the Mac with its window hidden, which only wants a number.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError, SAFE_HEADERS, STATUS } from "./http.js";
import { messages } from "./messages.js";
import type { Reader, State } from "./reader.js";

/** How often things are done while someone looks, in milliseconds. */
export interface EventTimes {
  /** Reading everything, also GitHub. */
  fullMs: number;
  /** Reading only this computer. */
  localMs: number;
  /** The same two while everyone listens quietly. */
  quietFullMs: number;
  quietLocalMs: number;
  /** Telling the pages that the connection is alive. */
  beatMs: number;
}

const TIMES: EventTimes = {
  fullMs: 60_000,
  localMs: 5000,
  quietFullMs: 300_000,
  quietLocalMs: 30_000,
  beatMs: 25_000,
};

/** The most pages at once. */
const MAX_CLIENTS = 20;

/** How much may wait for a page that does not take it; more, and it has to come back. */
const MAX_WAITING_BYTES = 4_000_000;

/** What tells a page how long to wait before it comes back, in milliseconds. */
const RETRY = "retry: 3000\n\n";

/** What tells a page that its connection is alive, and keeps it open on the way. */
const BEAT = "event: beat\ndata: {}\n\n";

/**
 * Writes the state as a notice.
 * @param state - It.
 * @returns The text: JSON has no line breaks.
 */
function noticeOf(state: State): string {
  return `event: board\ndata: ${JSON.stringify(state)}\n\n`;
}

/** The pages that look. */
export class Events {
  readonly #reader: Reader;

  readonly #times: EventTimes;

  /** Whether each one listens quietly. */
  readonly #clients = new Map<ServerResponse, boolean>();

  /** How it reads by itself now; null if it does not. */
  #rhythm: "usual" | "quiet" | null = null;

  #timers: NodeJS.Timeout[] = [];

  #beat: NodeJS.Timeout | undefined;

  constructor(reader: Reader, times: Partial<EventTimes> = {}) {
    this.#reader = reader;
    this.#times = { ...TIMES, ...times };
    this.#reader.onChange = (state) => this.#write(noticeOf(state));
  }

  /**
   * Keeps a connection open and writes the state in it, now and each time it changes. One
   * that is already closed is ignored.
   * @param request - What asks for it.
   * @param response - Where it is written.
   * @param isQuiet - Whether it does with few reads.
   * @throws HttpError if there are too many.
   * @example events.add(request, response)
   */
  add(
    request: IncomingMessage,
    response: ServerResponse,
    isQuiet = false,
  ): void {
    // NOTE: it left while its access was checked, and nothing would tell that it closes.
    if (response.destroyed || request.socket.destroyed) return;
    const isHead = request.method === "HEAD";
    if (!isHead && this.#clients.size >= MAX_CLIENTS) {
      throw new HttpError(STATUS.unavailable, messages.server.tooManyClients);
    }

    response.writeHead(STATUS.ok, {
      ...SAFE_HEADERS,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
    });

    if (isHead) {
      response.end();

      return;
    }

    response.on("close", () => this.#remove(response));
    response.on("error", () => this.#remove(response));
    this.#clients.set(response, isQuiet);
    const state = this.#reader.last();
    response.write(state === null ? RETRY : `${RETRY}${noticeOf(state)}`);
    this.#keepRhythm();
    void this.#open(isQuiet);
  }

  /**
   * Ends every connection.
   */
  close(): void {
    for (const client of this.#clients.keys()) {
      this.#remove(client);
      client.end();
    }
  }

  /**
   * Reads for one that just came, if what is known is older than its rhythm allows. What fails
   * is told by the board.
   * @param isQuiet - Whether it does with few reads.
   */
  async #open(isQuiet: boolean): Promise<void> {
    const { fullMs, quietFullMs } = this.#times;
    try {
      await this.#reader.current(isQuiet ? quietFullMs : fullMs);
    } catch {
      // NOTE: there is nothing to show yet; the next read will tell.
    }
  }

  /** Reads by itself as often as those that listen need. Without any, nothing is read. */
  #keepRhythm(): void {
    const isQuiet = [...this.#clients.values()].every(Boolean);
    const listened = isQuiet ? "quiet" : "usual";
    const rhythm = this.#clients.size === 0 ? null : listened;
    if (rhythm === this.#rhythm) return;
    const { fullMs, localMs, quietFullMs, quietLocalMs, beatMs } = this.#times;
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
    if (this.#rhythm === null) {
      this.#beat = setInterval(() => this.#write(BEAT), beatMs);
    }

    this.#rhythm = rhythm;
    if (rhythm === null) {
      clearInterval(this.#beat);

      return;
    }

    this.#timers = [
      setInterval(
        () => this.#reader.readSoon(),
        isQuiet ? quietFullMs : fullMs,
      ),
      setInterval(
        () => this.#reader.readLocalSoon(),
        isQuiet ? quietLocalMs : localMs,
      ),
    ];
  }

  /**
   * Forgets a page.
   * @param client - It.
   */
  #remove(client: ServerResponse): void {
    if (this.#clients.delete(client)) this.#keepRhythm();
  }

  /**
   * Writes in every page. One that does not take what it is sent is let go.
   * @param text - What.
   */
  #write(text: string): void {
    for (const client of this.#clients.keys()) {
      client.write(text);
      if (client.writableLength > MAX_WAITING_BYTES) {
        this.#remove(client);
        client.destroy();
      }
    }
  }
}
