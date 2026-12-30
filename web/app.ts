/** @file Where the page starts: joins the connection, the page and what the person touches. */
import { Deeds } from "./deeds.js";
import { Live } from "./live.js";
import { Page } from "./page.js";
import { Renewal } from "./renewal.js";
import { closableKeys, FILTERS, TABS } from "./state.js";
import { texts } from "./texts.js";

/** The version of the package, which the bundle writes here. */
declare const PAGE_VERSION: string;

/** How often it is looked at whether the panel is of another version. */
const RENEWAL_MS = 5000;

const page = new Page();
const live = new Live({
  board: (board) => page.show(board),
  found: () => page.found(),
  lost: (reason) => page.lost(reason),
});

const deeds = new Deeds(page, () => void live.look());

/**
 * Copies the link for the phone. Without `https` the browser may not allow it: then it is
 * selected, to copy it by hand.
 */
async function copyLink(): Promise<void> {
  const place = document.querySelector("#phone-link");
  if (place === null) return;
  const { copied, selected } = texts.settings;
  try {
    await navigator.clipboard.writeText(place.textContent);
    page.say(copied);
  } catch {
    getSelection()?.selectAllChildren(place);
    place.scrollIntoView({ block: "center" });
    page.say(selected);
  }
}

/** What each control does with what it has in `data-on`. */
const does: Record<string, (on: string) => Promise<void> | void> = {
  refresh: async () => deeds.refresh(),
  retry: async () => live.look(),
  settings: () => {
    const { board } = page;
    if (board === null) return;
    page.open({ kind: "settings", slots: board.settings.slots });
  },
  tab: (on) => {
    const tab = TABS.find((one) => one === on);
    if (tab !== undefined) page.go(tab);
  },
  filter: (on) => {
    page.filter = FILTERS.find((one) => one === on) ?? "all";
    page.draw();
  },
  repos: () => page.open({ kind: "repos" }),
  repo: (on) => {
    // NOTE: another page forgets what goes on, as the closing of several topics.
    if (deeds.isGoing()) page.say(texts.repos.wait);
    else location.assign(on);
  },
  groups: () => page.open({ kind: "groups" }),
  group: (on) => {
    page.choose(on || null);
    if (page.dialog.open) page.close();
    page.draw();
  },
  "all-halves": () => {
    page.allHalves = true;
    page.draw();
  },
  half: (on) => page.open({ kind: "half", key: on }),
  see: async (on) => deeds.see(on),
  more: async (on) => deeds.see(on),
  decisions: async (on) => deeds.see(on),
  start: async (on) => deeds.open("start", on),
  resume: async (on) => deeds.open("resume", on),
  close: async (on) => deeds.ask([on]),
  "close-many": async () => {
    const view = page.view();
    if (view !== null) await deeds.ask(closableKeys(view));
  },
  "confirm-close": async () => deeds.confirm(),
  "close-sheet": () => page.close(),
  slots: (on) => deeds.slots(Number(on)),
  terminal: async (on) => {
    const terminal = (["auto", "cmux", "default"] as const).find(
      (one) => one === on,
    );

    if (terminal !== undefined) await deeds.save({ terminal });
  },
  copy: copyLink,
};

/**
 * Whether something was touched beside the sheet.
 * @param event - The touch.
 * @returns True if so.
 */
function isBeside(event: MouseEvent): boolean {
  if (event.target !== page.dialog) return false;
  const { left, right, top, bottom } = page.dialog.getBoundingClientRect();
  const { clientX: x, clientY: y } = event;

  return x < left || x > right || y < top || y > bottom;
}

document.addEventListener("click", (event) => {
  if (isBeside(event)) {
    page.close();

    return;
  }

  const { target } = event;
  if (!(target instanceof Element)) return;
  const control = target.closest<HTMLElement>("[data-do]");
  if (control?.getAttribute("aria-disabled") !== "true") {
    void does[control?.dataset.do ?? ""]?.(control?.dataset.on ?? "");
  }
});

page.draw();
live.start();
const renewal = new Renewal(PAGE_VERSION, page, deeds);
setInterval(() => renewal.look(), RENEWAL_MS);
