/** @file What the person asks the panel to do, and what is done with each answer. */
import type { Decisions } from "../src/decisions.js";
import { act, read, write, type Answer } from "./live.js";
import type { Page } from "./page.js";
import {
  confirmableKeys,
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

/** How long the button that closes has to be there: a touch meant for what was before is not. */
const NOTICE_MS = 600;

/** How an action ended. */
interface Outcome {
  ok: boolean;
  /** Whether the panel answered: without that, it is not known if it was done. */
  known: boolean;
  text: string;
  reason: string | null;
}

/** A closing without an answer. */
interface Doubt {
  /** Where how it ended is told, if it is one of several. */
  results: Map<string, Closing> | null;
  /** When its repo was last read then: until it is read again, nothing says it is still open. */
  readAt: string | null;
}

/**
 * When the repo of a topic was read. The board has its own time, but the server dates each
 * answer, also with what it read before.
 * @param board - What was read.
 * @param key - The key of the topic.
 * @returns The time; null if it is not known.
 */
function repoReadAt(board: PageState | null, key: string): string | null {
  const card = board?.cards.find((one) => one.key === key);

  return board?.repos.find(({ repo }) => repo === card?.repo)?.readAt ?? null;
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
  if (!answer.reached) {
    return { ok: false, known: false, text: lost, reason: null };
  }

  const { ok, message, error, reason } = answer.data;
  const text = [message, error].find((one) => typeof one === "string");

  return {
    ok: ok === true,
    known: true,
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

  /** How many settings were sent and have no answer. */
  #unsaved = 0;

  /** The closing that goes on, also with its sheet closed. */
  #closings: Closings | null = null;

  /** What the button that closes would close, and since when it can be pressed. */
  #ready: { keys: string[]; at: number } | null = null;

  /** The closings without an answer, by the key of the topic. */
  readonly #doubts = new Map<string, Doubt>();

  /** Looks for the panel. */
  readonly #look: () => void;

  /**
   * Takes the page whose buttons these are.
   * @param page - It.
   * @param look - Looks for the panel, once it did not answer.
   */
  constructor(page: Page, look: () => void) {
    this.#page = page;
    this.#look = look;
    page.onDraw = () => this.#watch();
    page.onBoard = () => this.#settle();
  }

  /**
   * Whether something that was asked for has no answer yet.
   * @returns True if so.
   */
  isGoing(): boolean {
    const { busy, isRefreshing } = this.#page;

    return (
      busy.size > 0 ||
      isRefreshing ||
      this.#closings !== null ||
      this.#saving !== undefined ||
      this.#unsaved > 0
    );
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
      const own = page.view()?.board.problems ?? [];
      const isRead = !own.some(({ unread }) => unread);
      if (board.refreshing) page.say(later);
      else page.say(isRead ? done : texts.problems.unread);
    } else if (answer.reached) page.say(outcomeOf(answer).text);
    else this.#lose();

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

  /**
   * Closes what the open sheet asks about: one by one, also after one that is kept. After one
   * without an answer no other is tried.
   */
  async confirm(): Promise<void> {
    const page = this.#page;
    const { sheet } = page;
    const ready = this.#ready;
    if (sheet?.kind !== "close" || ready === null) return;
    if (Date.now() - ready.at < NOTICE_MS) return;
    const { keys } = ready;
    const [only = ""] = keys;
    if (keys.length === 1) {
      page.close();
      const outcome = await this.#close(only);
      page.say(outcome.text);

      return;
    }

    const results = new Map<string, Closing>();
    const closings = { ...sheet.closings, keys, results };
    this.#closings = closings;
    page.sheet = { kind: "close", closings };
    page.dialog.scrollTop = 0;
    let isCut = false;
    for (const key of keys) {
      results.set(key, { state: isCut ? "skipped" : "closing" });
      if (isCut) continue;
      page.draw();
      // oxlint-disable-next-line eslint/no-await-in-loop -- they are closed one by one
      const { ok, known, text } = await this.#close(key, results);
      if (known) results.set(key, { state: ok ? "closed" : "kept", text });
      isCut = !known;
    }

    this.#closings = null;
    page.draw();
    const { closed, kept, unknown } = countClosings(closings);
    this.#tell(texts.results.summary(closed, kept, unknown));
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
    page.tell(texts.settings.chosen(slots));
    clearTimeout(this.#saving);
    this.#saving = setTimeout(() => {
      this.#saving = undefined;
      void this.save({ slots });
    }, SAVE_MS);
  }

  /**
   * Saves a setting.
   * @param change - What changes.
   */
  async save(
    change: Partial<Pick<PageState["settings"], "slots" | "terminal">>,
  ): Promise<void> {
    const page = this.#page;
    this.#unsaved += 1;
    const { ok, text } = outcomeOf(await write("/api/config", change));
    this.#unsaved -= 1;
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

  /** Counts since when the button that closes is there; what it closes may change. */
  #watch(): void {
    const { sheet } = this.#page;
    const view = this.#page.view();
    const keys =
      sheet?.kind === "close" && view !== null
        ? confirmableKeys(sheet.closings, view)
        : [];

    if (keys.length === 0) this.#ready = null;
    else if (keys.join("\n") !== this.#ready?.keys.join("\n")) {
      this.#ready = { keys, at: Date.now() };
    }
  }

  /** Looks in a new board for how the closings without an answer ended. */
  #settle(): void {
    const page = this.#page;
    const { stillOpen, closedLater } = texts.results;
    for (const [key, { results, readAt }] of this.#doubts) {
      const card = page.board?.cards.find((one) => one.key === key);
      if (card?.steps.closed === true) {
        this.#doubts.delete(key);
        page.failures.delete(key);
        results?.set(key, { state: "closed", text: "" });
        this.#tell(closedLater(card.title));
      } else if (
        card?.steps.closed === false &&
        repoReadAt(page.board, key) !== readAt
      ) {
        // NOTE: the panel may still be closing it, so the next boards are looked at too.
        page.failures.set(key, stillOpen);
        results?.set(key, { state: "open" });
      }
    }
  }

  /**
   * Says how closing went. With its sheet open the list shows it, and the notice would cover
   * it: then it is only read aloud.
   * @param text - What.
   */
  #tell(text: string): void {
    const page = this.#page;
    if (page.sheet?.kind === "close") page.tell(text);
    else page.say(text);
  }

  /** The panel did not answer. */
  #lose(): void {
    this.#page.lost(null);
    this.#look();
  }

  /**
   * Closes a topic.
   * @param key - Its key.
   * @param results - Where how it ended is told, if it is one of several.
   * @returns How it ended.
   */
  async #close(
    key: string,
    results: Map<string, Closing> | null = null,
  ): Promise<Outcome> {
    const page = this.#page;
    this.#doubts.delete(key);
    const outcome = await this.#act("close", key);
    if (!outcome.known) {
      outcome.text = texts.results.unknownClose;
      this.#doubts.set(key, { results, readAt: repoReadAt(page.board, key) });
      results?.set(key, { state: "unknown" });
    }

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
    if (!answer.reached) this.#lose();

    return outcomeOf(answer);
  }
}
