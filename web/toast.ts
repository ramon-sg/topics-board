/** @file What the page says for a moment: a short notice at the bottom, and what is read aloud. */
import { patch } from "./dom.js";
import { html } from "./html.js";

/** How long a notice stays: a base and more for each letter. */
const BASE_MS = 3000;
const LETTER_MS = 45;

/** How long is waited to write what is read aloud, so what comes together is read together. */
const WRITE_MS = 60;

/** How long it stays, so it is not found later by who goes over the page. */
const TOLD_MS = 5000;

let timer: ReturnType<typeof setTimeout> | undefined;

let telling: ReturnType<typeof setTimeout> | undefined;

/** What is still to be read aloud. */
let waiting: string[] = [];

/** Where something was last written to be read aloud. */
let spoken: HTMLElement | null = null;

/** Empties it, so nothing old stays and the same text again is a change. */
function hush(): void {
  if (spoken !== null) spoken.textContent = "";
  spoken = null;
}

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
  patch(toast, html`<p>${text}</p>`);
  timer = setTimeout(
    () => patch(toast, html``),
    BASE_MS + LETTER_MS * text.length,
  );
}

/**
 * Reads something aloud, for who listens to the page.
 * @param place - Gives the element that is being listened to: an open sheet leaves out the
 *   rest of the page.
 * @param text - What.
 */
export function tell(place: () => HTMLElement, text: string): void {
  clearTimeout(telling);
  hush();
  waiting.push(text);
  telling = setTimeout(() => {
    spoken = place();
    spoken.textContent = waiting.join("\n");
    waiting = [];
    telling = setTimeout(hush, TOLD_MS);
  }, WRITE_MS);
}
