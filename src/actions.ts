/**
 * @file What the buttons of a topic do, once however many times they are pressed: whoever
 * presses while it goes on gets the same answer.
 */
import { buildBoard, type Card } from "./board.js";
import { closePreview, closeTopic, type CloseTools } from "./close.js";
import { ConfigError } from "./config.js";
import { withoutHome } from "./home.js";
import { HttpError, STATUS } from "./http.js";
import { messages } from "./messages.js";
import type { BoardInput } from "./places.js";
import { withoutPaths } from "./problems.js";
import type { ClosePreview } from "./preview.js";
import type { Programs } from "./programs.js";
import { UnreadError, type Reader } from "./reader.js";
import { resumeTopic, startTopic, type TopicTools } from "./start.js";
import { TerminalError } from "./terminal.js";

/** What can be done with a topic. */
export type ActionName = "start" | "resume" | "close";

/** What the page is told of an action. */
export interface Answer {
  ok: boolean;
  /** Null if it went well; `error` if something failed; `stopping` if it did not begin. */
  reason: string | null;
  /** For the user. */
  message: string;
  /** Only when closing: no worktree of it was found, so none was deleted. */
  onlyTerminal?: true;
}

/** What the actions need. */
export interface ActionTools {
  programs: Programs;
  /** Where the sessions of Claude are. */
  sessionsFolder: string;
  /** Opens a terminal, if not as usual. */
  open?: TopicTools["open"];
  /** Closes a topic, if not as usual. */
  close?: typeof closeTopic;
  /** Says what closing would delete, if not as usual. */
  closePreview?: typeof closePreview;
  /** Writes a line of the log. */
  log: (line: string) => void;
}

/** One going on. */
interface Going {
  name: ActionName;
  answer: Promise<Answer>;
}

/**
 * The text for something that failed.
 * @param error - What was thrown.
 * @param home - The home folder.
 * @returns What it says if it was written for the user; a general one if not.
 */
function textOf(error: unknown, home: string): string {
  // NOTE: closeTopic throws plain errors for the user; those of the system have a code.
  const isForUser =
    error instanceof ConfigError ||
    error instanceof TerminalError ||
    error instanceof UnreadError ||
    (error instanceof Error &&
      error.constructor === Error &&
      !("code" in error));

  return isForUser ? withoutPaths(error.message, home) : messages.server.failed;
}

/** Does what the buttons ask. There is one for the server. */
export class Actions {
  readonly #reader: Reader;

  readonly #tools: ActionTools;

  readonly #home: string;

  readonly #going = new Map<string, Going>();

  readonly #previews = new Map<string, Promise<ClosePreview>>();

  #isStopping = false;

  /** The last close that was asked for. */
  #lastClose: Promise<unknown> = Promise.resolve();

  constructor(reader: Reader, tools: ActionTools, home: string) {
    this.#reader = reader;
    this.#tools = tools;
    this.#home = home;
  }

  /**
   * Does something with a topic, or joins who is doing it.
   * @param name - What.
   * @param card - The topic, as it is known.
   * @returns What happened. It does not throw.
   * @example await actions.run("start", card) // { ok: true, reason: null, message: "…" }
   */
  async run(name: ActionName, card: Card): Promise<Answer> {
    const going = this.#going.get(card.key);
    if (going?.name === name) return going.answer;
    if (going !== undefined) {
      const message = messages.server.otherAction;

      return { ok: false, reason: "other-action", message };
    }

    const answer = this.#do(name, card);
    this.#going.set(card.key, { name, answer });

    return answer;
  }

  /**
   * What closing a topic would delete.
   * @param card - It.
   * @returns The files, by their path in the worktree.
   * @throws HttpError if it cannot be known.
   * @example (await actions.preview(card)).ignored
   */
  async preview(card: Card): Promise<ClosePreview> {
    const { closePreview: look = closePreview } = this.#tools;
    const { key } = card;
    const reading =
      this.#previews.get(key) ?? look(card, this.#closeTools(card));

    this.#previews.set(key, reading);
    try {
      const { ignored, more } = await reading;

      return withoutHome({ ignored, more }, this.#home);
    } catch (error) {
      throw new HttpError(STATUS.failed, textOf(error, this.#home));
    } finally {
      this.#previews.delete(key);
    }
  }

  /**
   * Starts none of the closes that wait their turn.
   * @returns When what goes on ends.
   * @example await actions.stop()
   */
  async stop(): Promise<void> {
    this.#isStopping = true;
    await Promise.all([...this.#going.values()].map(({ answer }) => answer));
  }

  /**
   * What goes on now.
   * @returns Each one as in the log.
   * @example actions.running() // ["close list"]
   */
  running(): string[] {
    return [...this.#going].map(
      ([key, { name }]) => `${name} ${key.slice(key.lastIndexOf(":") + 1)}`,
    );
  }

  /**
   * What closing needs.
   * @param card - The topic.
   * @param onRead - Gets what is read.
   * @returns It.
   */
  #closeTools(card: Card, onRead?: (input: BoardInput) => void): CloseTools {
    const { programs, sessionsFolder } = this.#tools;

    return {
      programs,
      sessionsFolder,
      read: async () => {
        const input = await this.#reader.fresh(card.mainRepo);
        onRead?.(input);

        return input;
      },
    };
  }

  /**
   * Does something, tells it in the log and has its repo read again.
   * @param name - What.
   * @param card - The topic.
   * @returns What happened.
   */
  async #do(name: ActionName, card: Card): Promise<Answer> {
    let answer: Answer;
    try {
      answer = await (name === "close"
        ? this.#close(card)
        : this.#open(name, card));
    } catch (error) {
      const message = textOf(error, this.#home);
      const isUnknown = error instanceof TerminalError && error.maybeOpened;
      answer = { ok: false, reason: isUnknown ? "unknown" : "error", message };
    }

    // NOTE: it may be open, so nobody starts it again until it shows or the time runs out.
    if (answer.reason === "unknown" && name !== "close") {
      this.#reader.starting.begin(card.key, name);
    }

    this.#going.delete(card.key);
    this.#tools.log(`${name} ${card.id}: ${answer.reason ?? "ok"}`);
    this.#reader.publish();
    if (!this.#isStopping) this.#reader.readRepoSoon(card.mainRepo);

    return answer;
  }

  /**
   * Starts or resumes a topic.
   * @param name - Which of both.
   * @param card - The topic.
   * @returns What happened.
   * @throws Error if nothing could be opened.
   */
  async #open(name: "start" | "resume", card: Card): Promise<Answer> {
    const { programs, open } = this.#tools;
    const tools: TopicTools = {
      programs,
      starting: this.#reader.starting,
      read: async () => this.#reader.fresh(card.mainRepo),
      ...(open !== undefined && { open }),
    };

    const board = this.#reader.last();
    if (board === null) throw new Error(messages.server.failed);
    const opened = await (name === "start"
      ? startTopic(card, board, tools)
      : resumeTopic(card, tools));

    return opened.ok
      ? { ok: true, reason: null, message: messages.start.done }
      : {
          ok: false,
          reason: opened.reason,
          message: messages.start[opened.reason],
        };
  }

  /**
   * Closes a topic, after those that were asked for before.
   * @param card - The topic.
   * @returns What happened.
   */
  async #close(card: Card): Promise<Answer> {
    const answer = this.#closeAfter(this.#lastClose, card);
    this.#lastClose = answer;

    return answer;
  }

  /**
   * Closes a topic when another one ends.
   * @param before - The other one, whatever comes of it.
   * @param card - The topic.
   * @returns What happened.
   * @throws Error if something needed is missing.
   */
  async #closeAfter(before: Promise<unknown>, card: Card): Promise<Answer> {
    await Promise.allSettled([before]);
    if (this.#isStopping) {
      const message = messages.server.stopping;

      return { ok: false, reason: "stopping", message };
    }

    const { close = closeTopic } = this.#tools;
    let { hasWorktree } = card;
    let nested: string | null = null;
    const tools = this.#closeTools(card, (input) => {
      const { cards } = buildBoard(input);
      const fresh = cards.find(({ key }) => key === card.key);
      hasWorktree = fresh?.hasWorktree ?? hasWorktree;
    });

    const reason = await close(card, {
      ...tools,
      onNested: (path) => {
        nested = path;
      },
    });

    if (reason !== null) {
      const message =
        reason === "dirty" && nested !== null
          ? messages.close.nested(nested)
          : messages.close[reason];

      return { ok: false, reason, message };
    }

    const { done, onlyTerminal } = messages.close;

    return hasWorktree
      ? { ok: true, reason: null, message: done }
      : { ok: true, reason: null, message: onlyTerminal, onlyTerminal: true };
  }
}
