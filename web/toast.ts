/** @file The short notice at the bottom, which is also read aloud. */
import { patch } from "./dom.js";
import { html } from "./html.js";

/** How long a notice stays: a base and more for each letter. */
const BASE_MS = 3000;
const LETTER_MS = 45;

/** How long is waited to write in it, so who listens to the page hears that it changed. */
const WRITE_MS = 60;

let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Puts the notice where it can be seen: with a sheet open, inside it.
 * @param sheet - What may be open over the page.
 * @param toast - Where the notice is written.
 */
export function placeToast(sheet: HTMLDialogElement, toast: HTMLElement): void {
  const home = sheet.open ? sheet : document.body;
  if (toast.parentElement !== home) home.append(toast);
}

/**
 * Says something for a moment.
 * @param toast - Where.
 * @param text - What.
 * @example say(toast, "Tema cerrado")
 */
export function say(toast: HTMLElement, text: string): void {
  clearTimeout(timer);
  patch(toast, html``);
  timer = setTimeout(() => {
    patch(toast, html`<p>${text}</p>`);
    timer = setTimeout(
      () => patch(toast, html``),
      BASE_MS + LETTER_MS * text.length,
    );
  }, WRITE_MS);
}
