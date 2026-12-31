/** @file What is on the page and how it is drawn: one state, and one way to show it. */
import { controlOf, focusHeading, nameOf, patch, patchList } from "./dom.js";
import {
  renderCloseMany,
  renderColumn,
  renderGroups,
  renderHalves,
  renderList,
  renderNav,
  renderNotices,
  renderOffline,
  renderPlans,
  renderTop,
  renderWhy,
  renderWarnings,
  type Trouble,
} from "./render.js";
import { html } from "./html.js";
import { nameOfRepo } from "../src/address.js";
import { renderMissing } from "./repos.js";
import { renderSheet } from "./sheets.js";
import {
  boardOf,
  chosenGroup,
  COLUMNS,
  isFirstRead,
  isNewer,
  sectionCards,
  seenRepo,
  TABS,
  wayOut,
  withSettled,
  type Action,
  type Filter,
  type PageState,
  type Settled,
  type Sheet,
  type Tab,
  type View,
} from "./state.js";
import { texts } from "./texts.js";
import { placeToast, say, tell } from "./toast.js";

/** Where the chosen group of each repo is kept: the address of the repo goes after. */
const GROUP_KEY = "topics-board.group:";

/** The section seen first. */
const FIRST_TAB = "yours";

/** How long a ticket takes to tear off; the styles have the same time. */
const TEAR_MS = 700;

/** How often the page is looked at again: what it says of the time changes. */
const TICK_MS = 20_000;

/**
 * An element of the page.
 * @param id - Its id.
 * @returns It.
 * @throws Error if it is not there: the page is broken.
 */
function part(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`#${id}`);
  if (element === null) throw new Error(id);

  return element;
}

/**
 * Names an element for who does not see it.
 * @param id - Its id.
 * @param text - What it is.
 */
function name(id: string, text: string): void {
  part(id).setAttribute("aria-label", text);
}

/**
 * What was kept the last time.
 * @param key - Its name.
 * @returns It; null without one or if the browser keeps nothing.
 */
function saved(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Keeps something for the next time.
 * @param key - Its name.
 * @param value - It; null to forget it.
 */
function keep(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // NOTE: a browser that keeps nothing still works for now.
  }
}

/** The page. What changes its state calls `draw` after. */
export class Page {
  board: PageState | null = null;

  /** The repo of the address; null until something was read, or if it is of none. */
  repo: string | null = null;

  group = saved(GROUP_KEY + location.pathname);

  tab: Tab = FIRST_TAB;

  filter: Filter = "all";

  allHalves = false;

  /** Why the panel does not answer; null while it does. */
  trouble: Trouble | null = null;

  sheet: Sheet | null = null;

  isRefreshing = false;

  readonly busy = new Map<string, Action>();

  readonly failures = new Map<string, string>();

  readonly settled = new Map<string, Settled>();

  readonly dialog = part("sheet") as HTMLDialogElement;

  /** What is done each time the page is drawn. */
  onDraw: () => void = () => {};

  /** What is done with each new board, before it is drawn. */
  onBoard: () => void = () => {};

  readonly #toast = part("toast");

  /** The tickets that are tearing off. */
  readonly #torn = new Set<string>();

  #seenAt: number | null = null;

  /** What opened the sheet: the focus goes back there. */
  #opener: string | null = null;

  constructor() {
    const { sections, refresh, settings } = texts;
    for (const tab of TABS) {
      part(`title-${tab}`).textContent = sections[tab].title;
    }

    part("idle").textContent = sections.idle;
    name("nav", sections.label);
    name("refresh", refresh.label);
    name("settings", settings.title);
    this.dialog.addEventListener("close", () => this.#closed());
    setInterval(() => this.draw(), TICK_MS);
  }

  /**
   * What the page shows now.
   * @returns It; null while nothing was read.
   */
  view(): View | null {
    if (this.board === null) return null;
    const now = Date.now();
    const whole = withSettled(this.board, this.settled, now);
    const { repo } = this;
    const board = repo === null ? whole : boardOf(whole, repo);

    return {
      board,
      repo,
      now,
      group: chosenGroup(board, this.group),
      filter: this.filter,
      offline: this.trouble !== null,
      busy: this.busy,
      failures: this.failures,
      allHalves: this.allHalves,
    };
  }

  /**
   * Takes what was read.
   * @param board - It.
   */
  show(board: PageState): void {
    if (!isNewer(board, this.board)) return;
    const before = new Map(
      this.board?.cards.map((card) => [card.key, card.reason ?? card.section]),
    );

    for (const { key, reason, section } of board.cards) {
      if (before.get(key) !== (reason ?? section)) this.failures.delete(key);
    }

    this.board = board;
    const way = wayOut(location.pathname, board);
    if (way !== null) {
      // NOTE: another load, and not only another address: the icon of the phone is made from it.
      location.replace(way);

      return;
    }

    this.repo = seenRepo(location.pathname, board);
    this.onBoard();
    this.draw();
  }

  /** The panel answered. */
  found(): void {
    this.#seenAt = Date.now();
    if (this.trouble === null) return;
    this.trouble = null;
    this.draw();
    this.tell(texts.offline.back);
  }

  /**
   * The panel does not answer.
   * @param reason - Why, if it said it.
   */
  lost(reason: string | null): void {
    const isNews = this.trouble === null || this.trouble.reason !== reason;
    this.trouble = { reason };
    this.draw();
    if (isNews) this.tell(reason ?? texts.offline.title);
  }

  /** Shows the state. Only what is different changes. */
  draw(): void {
    const view = this.view();
    patch(part("offline"), renderOffline(this.trouble, this.#seenAt));
    this.#drawTools(view);
    part("main").hidden = view === null;
    part("nav").hidden = view === null;
    const isFirst = view !== null && isFirstRead(view);
    part("skeleton").hidden =
      this.trouble !== null || (view !== null && !isFirst);
    document.body.toggleAttribute("data-first", isFirst);
    if (view === null) {
      const { loading, noBoard, firstRead } = texts.top;
      const isLost = this.trouble !== null;
      patch(
        part("top"),
        html`<h1>${isLost ? noBoard : loading}</h1>
          <p>${!isLost && firstRead}</p>`,
      );

      return;
    }

    const isMissing = view.repo === null && view.board.names.length > 0;
    part("missing").hidden = !isMissing;
    if (isMissing) {
      part("main").hidden = true;
      part("nav").hidden = true;
      part("skeleton").hidden = true;
      document.title = texts.title;
      if (this.dialog.open) this.close();
      patch(part("top"), html`<h1>${texts.repos.missing}</h1>`);
      patch(part("missing"), renderMissing());

      return;
    }

    document.body.dataset.tab = this.tab;
    document.body.toggleAttribute("data-empty", view.board.cards.length === 0);
    const { length } = sectionCards(view, FIRST_TAB);
    const title = view.repo === null ? texts.title : nameOfRepo(view.repo);
    document.title = length === 0 ? title : `(${length}) ${title}`;
    patch(part("top"), renderTop(view));
    patch(part("notices"), renderNotices(view));
    this.#drawGroups(view);
    patch(part("close-many"), renderCloseMany(view));
    for (const section of COLUMNS) {
      const list = part(`list-${section}`);
      const { length: count } = sectionCards(view, section);
      part(section).toggleAttribute("data-none", count === 0);
      patch(part(`why-${section}`), renderWhy(view, section));
      patchList(list, renderColumn(view, section), this.#held());
    }

    patch(part("plans"), renderPlans(view));
    patch(part("halves"), renderHalves(view));
    patch(part("list-topics"), renderList(view));
    patch(part("warnings"), renderWarnings(view));
    patch(part("nav"), renderNav(view, this.tab));
    if (this.sheet !== null) {
      patch(part("sheet-body"), renderSheet(this.sheet, view));
    }

    this.onDraw();
  }

  /**
   * Shows the groups. What a person chose in a list no longer follows its HTML, so it is set.
   * @param view - What the page shows.
   */
  #drawGroups(view: View): void {
    patch(part("groups"), renderGroups(view));
    const select = document.querySelector<HTMLSelectElement>("#group");
    if (select !== null) select.value = view.group ?? "";
  }

  /**
   * Opens a sheet, or changes the one that is open.
   * @param sheet - What it has.
   */
  open(sheet: Sheet): void {
    if (!this.dialog.open) this.#opener = nameOf(document.activeElement);
    this.sheet = sheet;
    this.draw();
    if (!this.dialog.open) this.dialog.showModal();
    this.dialog.scrollTop = 0;
    placeToast(this.dialog, this.#toast);
  }

  /** Closes the sheet. */
  close(): void {
    this.dialog.close();
  }

  /**
   * Goes to a section.
   * @param tab - Which one.
   */
  go(tab: Tab): void {
    if (this.tab === tab) return;
    this.tab = tab;
    this.draw();
    if (part("nav").getClientRects().length > 0) scrollTo(0, 0);
  }

  /**
   * Chooses a group and remembers it.
   * @param key - Its key; null for all.
   */
  choose(key: string | null): void {
    this.group = key;
    this.allHalves = false;
    keep(GROUP_KEY + location.pathname, key);
  }

  /**
   * Says something for a moment, also aloud.
   * @param text - What.
   */
  say(text: string): void {
    placeToast(this.dialog, this.#toast);
    say(this.#toast, text);
    this.tell(text);
  }

  /**
   * Says something only aloud: it is already on the page.
   * @param text - What.
   */
  tell(text: string): void {
    tell(() => part(this.dialog.open ? "told-sheet" : "told"), text);
  }

  /**
   * Tears off the ticket of a topic that was closed.
   * @param key - The key of the topic.
   */
  tear(key: string): void {
    const ticket = [...part(`list-${FIRST_TAB}`).children].find(
      (one) => (one as HTMLElement).dataset.key === key,
    );

    const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (ticket === undefined || isStill) return;
    if (ticket.getClientRects().length === 0) return;
    this.#torn.add(key);
    ticket.classList.add("tear");
    setTimeout(() => {
      this.#torn.delete(key);
      this.draw();
    }, TEAR_MS);
  }

  /**
   * The tickets that stay for now: those tearing off, and those being closed that already
   * left the board.
   * @returns Their keys.
   */
  #held(): Set<string> {
    const closing = [...this.busy]
      .filter(([, action]) => action === "close")
      .map(([key]) => key);

    return new Set([...this.#torn, ...closing]);
  }

  /**
   * Shows how the two buttons of the top are.
   * @param view - What the page shows.
   */
  #drawTools(view: View | null): void {
    const { label, going } = texts.refresh;
    const isGoing = this.isRefreshing || view?.board.refreshing !== false;
    const refresh = part("refresh");
    const isOff = this.trouble !== null || view === null;
    refresh.classList.toggle("going", isGoing && this.trouble === null);
    name("refresh", isGoing ? going : label);
    refresh.setAttribute("aria-disabled", String(isOff || this.isRefreshing));
    part("settings").setAttribute("aria-disabled", String(view === null));
  }

  /** Forgets the sheet and puts the focus where it was, or near. */
  #closed(): void {
    // NOTE: the notice of a sheet that closed may come after another one opened.
    if (this.dialog.open) return;
    this.sheet = null;
    placeToast(this.dialog, this.#toast);
    patch(part("sheet-body"), html``);
    const { activeElement } = document;
    if (activeElement !== null && activeElement !== document.body) return;
    const again =
      this.#opener === null ? undefined : controlOf(document, this.#opener);

    if (again === undefined) focusHeading(part(`title-${this.tab}`));
    else again.focus({ preventScroll: true });
  }
}
