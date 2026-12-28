/** @file What the person asks the panel to do, and what is done with each answer. */
import type { Decisions } from "../src/decisions.js";
import { act, read, write, type Answer } from "./live.js";
import type { Page } from "./page.js";
import {
  countClosings,
  type Action,
  type Closing,
  type Closings,
  type Load,
  type PageState,
  type Preview,
} from "./state.js";
import { texts } from "./texts.js";

/** How long is waited for what depends on GitHub or on git. */
const SLOW_MS = 180_000;

/** How long is waited after the last touch before saving how many topics at once. */
const SAVE_MS = 600;

/** How an action ended. */
interface Outcome {
  ok: boolean;
  text: string;
  reason: string | null;
}

/**
 * The address of something of a topic.
 * @param key - The key of the topic.
 * @param what - The last part of the address.
 * @returns It.
 */
function pathOf(key: string, what: Action | "decisions"): string {
  return `/api/topics/${encodeURIComponent(key)}/${what}`;
}

/**
 * What an answer says, for the person.
 * @param answer - What the panel answered.
 * @returns How it ended.
 */
function outcomeOf(answer: Answer): Outcome {
  const { lost, odd } = texts.results;
  if (!answer.reached) return { ok: false, text: lost, reason: null };
  const { ok, message, error, reason } = answer.data;
  const text = [message, error].find((one) => typeof one === "string");

  return {
    ok: ok === true,
    text: text ?? odd,
    reason: typeof reason === "string" ? reason : null,
  };
}

/**
 * Reads something of a topic for a sheet.
 * @param path - Its address.
 * @param list - The name of the list the answer has to have.
 * @returns It, or why it could not be read.
 */
async function load<T>(path: string, list: string): Promise<Load<T>> {
  const answer = await read(path, SLOW_MS);
  if (!answer.reached) return { state: "failed", text: texts.offline.title };
  if (Array.isArray(answer.data[list])) {
    return { state: "ready", value: answer.data as T };
  }

  return { state: "failed", text: outcomeOf(answer).text };
}

/** What can be asked. */
export class Deeds {
  readonly #page: Page;

  #saving: ReturnType<typeof setTimeout> | undefined;

  /** The closing that goes on, also with its sheet closed. */
  #closings: Closings | null = null;

  constructor(page: Page) {
    this.#page = page;
  }

  /** Reads everything again. */
  async refresh(): Promise<void> {
    const page = this.#page;
    page.isRefreshing = true;
    page.draw();
    const answer = await write("/api/refresh");
    page.isRefreshing = false;
    if (answer.reached && Array.isArray(answer.data.cards)) {
      const board = answer.data as unknown as PageState;
      page.show(board);
      const { done, later } = texts.refresh;
      const { length } = board.problems.filter(({ unread }) => unread);
      if (board.refreshing) page.say(later);
      else page.say(length === 0 ? done : texts.problems.unread(length));
    } else if (answer.reached) page.say(outcomeOf(answer).text);
    else page.lost(null);

    page.draw();
  }

  /**
   * Starts a topic, or opens its session again.
   * @param action - Which of the two.
   * @param key - The key of the topic.
   */
  async open(action: "start" | "resume", key: string): Promise<void> {
    const page = this.#page;
    const outcome = await this.#act(action, key);
    if (!outcome.ok && outcome.reason !== "starting") {
      page.failures.set(key, outcome.text);
      page.draw();
      page.say(outcome.text);

      return;
    }

    page.settled.set(key, { action, at: Date.now() });
    const { sheet } = page;
    if (sheet?.kind === "topic" && sheet.key === key) page.close();
    if (action === "start") page.go("working");
    page.draw();
    page.say(outcome.text);
  }

  /**
   * Opens the sheet of a topic and asks for its decisions, if it may have them.
   * @param key - The key of the topic.
   */
  async see(key: string): Promise<void> {
    const page = this.#page;
    const card = page.board?.cards.find((one) => one.key === key);
    const mayHave = (card?.prs.length ?? 0) > 0;
    const sheet = {
      kind: "topic" as const,
      key,
      decisions: mayHave ? ({ state: "loading" } as Load<Decisions>) : null,
    };

    page.open(sheet);
    if (!mayHave) return;
    const decisions = await load<Decisions>(
      pathOf(key, "decisions"),
      "decisions",
    );

    if (page.sheet !== sheet) return;
    page.sheet = { ...sheet, decisions };
    page.draw();
  }

  /**
   * Asks before closing, saying what would be deleted. If some are being closed, shows how
   * that goes.
   * @param keys - The keys of the topics.
   */
  async ask(keys: string[]): Promise<void> {
    const page = this.#page;
    if (this.#closings !== null && keys.length > 1) {
      page.open({ kind: "close", closings: this.#closings });

      return;
    }

    const titles = new Map(
      page.board?.cards.map(({ key, title }) => [key, title]),
    );

    const previews = new Map<string, Load<Preview>>();
    page.open({
      kind: "close",
      closings: { keys, titles, previews, results: null },
    });

    await Promise.all(
      keys.map(async (key) => {
        previews.set(key, await load<Preview>(pathOf(key, "close"), "ignored"));
        page.draw();
      }),
    );
  }

  /** Closes what the open sheet asks about: one by one, whatever happens with each. */
  async confirm(): Promise<void> {
    const page = this.#page;
    const { sheet } = page;
    if (sheet?.kind !== "close" || sheet.closings.results !== null) return;
    const { keys } = sheet.closings;
    const [only = ""] = keys;
    if (keys.length === 1) {
      page.close();
      const outcome = await this.#close(only);
      page.say(outcome.text);

      return;
    }

    const results = new Map<string, Closing>();
    const closings = { ...sheet.closings, results };
    this.#closings = closings;
    page.sheet = { kind: "close", closings };
    page.dialog.scrollTop = 0;
    for (const key of keys) {
      results.set(key, { state: "closing" });
      page.draw();
      // oxlint-disable-next-line eslint/no-await-in-loop -- they are closed one by one
      const { ok, text } = await this.#close(key);
      results.set(key, { state: ok ? "closed" : "kept", text });
      page.draw();
    }

    this.#closings = null;
    const { closed, kept } = countClosings(closings);
    // NOTE: with the sheet open the list says it, and the notice would cover it.
    if (page.sheet?.kind !== "close") {
      page.say(texts.results.summary(closed, kept));
    }
  }

  /**
   * Changes how many topics at once. It is saved when the person stops touching.
   * @param by - How much.
   */
  slots(by: number): void {
    const page = this.#page;
    if (page.sheet?.kind !== "settings") return;
    const slots = page.sheet.slots + by;
    page.sheet = { kind: "settings", slots };
    page.draw();
    clearTimeout(this.#saving);
    this.#saving = setTimeout(() => void this.save({ slots }), SAVE_MS);
  }

  /**
   * Saves a setting.
   * @param change - What changes.
   */
  async save(
    change: Partial<Pick<PageState["settings"], "slots" | "terminal">>,
  ): Promise<void> {
    const page = this.#page;
    const { ok, text } = outcomeOf(await write("/api/config", change));
    if (page.board === null) return;
    if (ok) {
      const { settings, slots } = page.board;
      page.board = {
        ...page.board,
        settings: { ...settings, ...change },
        slots: { ...slots, total: change.slots ?? slots.total },
      };
    } else if (page.sheet?.kind === "settings") {
      page.sheet = { kind: "settings", slots: page.board.settings.slots };
    }

    page.draw();
    page.say(text);
  }

  /**
   * Closes a topic.
   * @param key - Its key.
   * @returns How it ended.
   */
  async #close(key: string): Promise<Outcome> {
    const page = this.#page;
    const outcome = await this.#act("close", key);
    if (outcome.ok) {
      page.tear(key);
      page.settled.set(key, { action: "close", at: Date.now() });
    } else page.failures.set(key, outcome.text);

    page.draw();

    return outcome;
  }

  /**
   * Asks the panel to do something with a topic, which waits meanwhile.
   * @param action - What.
   * @param key - The key of the topic.
   * @returns How it ended.
   */
  async #act(action: Action, key: string): Promise<Outcome> {
    const page = this.#page;
    page.failures.delete(key);
    page.busy.set(key, action);
    page.draw();
    const answer = await act(pathOf(key, action));
    page.busy.delete(key);
    if (!answer.reached) page.lost(null);

    return outcomeOf(answer);
  }
}
