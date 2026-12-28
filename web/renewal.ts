/**
 * @file A page may stay open for days while the panel is updated: with a panel of another
 * version it loads itself again, once it cuts nothing.
 */
import type { Deeds } from "./deeds.js";
import type { Page } from "./page.js";

/** Where the version it was loaded again for is kept, while the window is open. */
const KEY = "topics-board.renewed";

/** What it uses of the browser. */
export interface RenewalTools {
  /** Where to keep it; it may throw. */
  store: () => Pick<Storage, "getItem" | "setItem">;
  reload: () => void;
}

/** Loads the page again when it is of another version. */
export class Renewal {
  readonly #own: string;

  readonly #page: Page;

  readonly #deeds: Deeds;

  readonly #tools: RenewalTools;

  /**
   * Takes what it looks at.
   * @param own - The version of the page.
   * @param page - It.
   * @param deeds - What the person asked for.
   * @param tools - What it uses of the browser.
   */
  constructor(
    own: string,
    page: Page,
    deeds: Deeds,
    tools: RenewalTools = {
      store: () => sessionStorage,
      reload: () => location.reload(),
    },
  ) {
    this.#own = own;
    this.#page = page;
    this.#deeds = deeds;
    this.#tools = tools;
  }

  /** Loads the page again, if it has to and nothing is going on. */
  look(): void {
    const { board, trouble, dialog } = this.#page;
    // NOTE: a panel from before versions were told has none.
    const version: string | undefined = board?.version;
    if (version === undefined || version === this.#own) return;
    if (trouble !== null || dialog.open || this.#deeds.isGoing()) return;
    if (this.#isFirst(version)) this.#tools.reload();
  }

  /**
   * Whether it was not loaded again for a version yet, and writes down that it is now.
   * @param version - The one of the panel.
   * @returns False also if the browser keeps nothing: it could go on forever.
   */
  #isFirst(version: string): boolean {
    try {
      const store = this.#tools.store();
      if (store.getItem(KEY) === version) return false;
      store.setItem(KEY, version);

      return store.getItem(KEY) === version;
    } catch {
      return false;
    }
  }
}
