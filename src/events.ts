/**
 * @file The live notices: each open page gets the state when it changes. Only while there is
 * one is anything read by itself.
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
  /** Telling the pages that the connection is alive. */
  beatMs: number;
}

const TIMES: EventTimes = {
  fullMs: 60_000,
  localMs: 5000,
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

  readonly #clients = new Set<ServerResponse>();

  #timers: NodeJS.Timeout[] = [];

  constructor(reader: Reader, times: EventTimes = TIMES) {
    this.#reader = reader;
    this.#times = times;
    this.#reader.onChange = (state) => this.#write(noticeOf(state));
  }

  /**
   * Keeps a connection open and writes the state in it, now and each time it changes. One
   * that is already closed is ignored.
   * @param request - What asks for it.
   * @param response - Where it is written.
   * @throws HttpError if there are too many.
   * @example events.add(request, response)
   */
  add(request: IncomingMessage, response: ServerResponse): void {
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
    this.#clients.add(response);
    const state = this.#reader.last();
    response.write(state === null ? RETRY : `${RETRY}${noticeOf(state)}`);
    if (this.#clients.size === 1) this.#start();
    void this.#open();
  }

  /**
   * Ends every connection.
   */
  close(): void {
    for (const client of this.#clients) {
      this.#remove(client);
      client.end();
    }
  }

  /** Reads for a page that just came. What fails is told by the board. */
  async #open(): Promise<void> {
    try {
      await this.#reader.current();
    } catch {
      // NOTE: there is nothing to show yet; the next read will tell.
    }
  }

  /** Reads by itself from now on. */
  #start(): void {
    const { fullMs, localMs, beatMs } = this.#times;
    this.#timers = [
      setInterval(() => this.#reader.readSoon(), fullMs),
      setInterval(() => this.#reader.readLocalSoon(), localMs),
      setInterval(() => this.#write(BEAT), beatMs),
    ];
  }

  /**
   * Forgets a page; without any, nothing else is read.
   * @param client - It.
   */
  #remove(client: ServerResponse): void {
    this.#clients.delete(client);
    if (this.#clients.size > 0) return;
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
  }

  /**
   * Writes in every page. One that does not take what it is sent is let go.
   * @param text - What.
   */
  #write(text: string): void {
    for (const client of this.#clients) {
      client.write(text);
      if (client.writableLength > MAX_WAITING_BYTES) {
        this.#remove(client);
        client.destroy();
      }
    }
  }
}
