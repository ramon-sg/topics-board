/**
 * @file Puts HTML in the page touching only what changed: what stays the same keeps its
 * place, its scroll and its animation, and the focus stays where it was.
 */
import type { Html } from "./html.js";
import type { Item } from "./render.js";

/** What each element shows, to know if it changes. */
const shown = new WeakMap<Element, string>();

/**
 * What tells one control of the page from the others.
 * @param element - It.
 * @returns It; null if it is not a control.
 */
export function nameOf(element: Element | null): string | null {
  return element instanceof HTMLElement && element.dataset.do !== undefined
    ? `${element.dataset.do} ${element.dataset.on ?? ""}`
    : null;
}

/**
 * Finds a control.
 * @param root - Where.
 * @param name - What `nameOf` said of it.
 * @returns It, or undefined.
 */
export function controlOf(
  root: ParentNode,
  name: string,
): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>("[data-do]")].find(
    (one) => nameOf(one) === name && one.getClientRects().length > 0,
  );
}

/**
 * Puts the focus in the heading of a part of the page: what had it is gone.
 * @param element - Something of that part.
 */
export function focusHeading(element: Element | null): void {
  const heading = element
    ?.closest(".sh, section")
    ?.querySelector<HTMLElement>("h2[tabindex]");

  heading?.focus({ preventScroll: true });
}

/**
 * Changes what an element shows.
 * @param element - It.
 * @param content - What it has to show.
 * @returns Whether it was something else.
 * @example patch(top, renderTop(view))
 */
export function patch(element: Element, content: Html): boolean {
  if (shown.get(element) === content.text) return false;
  const { activeElement } = document;
  const isInside = activeElement !== null && element.contains(activeElement);
  const name = isInside ? nameOf(activeElement) : null;
  element.innerHTML = content.text;
  shown.set(element, content.text);
  if (name !== null) {
    const again = controlOf(element, name);
    if (again === undefined) focusHeading(element);
    else again.focus({ preventScroll: true });
  } else if (isInside) focusHeading(element);

  return true;
}

/**
 * The key of a part of a list.
 * @param element - It.
 * @returns Its key; empty without one.
 */
function keyOf(element: Element): string {
  return (element as HTMLElement).dataset.key ?? "";
}

/**
 * Finds where the next part of a list goes, past those that stay only for now.
 * @param from - Where to look from.
 * @param wanted - The keys of the parts the list has to have.
 * @returns The part that is there; null at the end.
 */
function nextPlace(
  from: Element | null,
  wanted: ReadonlySet<string>,
): Element | null {
  let place = from;
  while (place !== null && !wanted.has(keyOf(place))) {
    place = place.nextElementSibling;
  }

  return place;
}

/**
 * Changes a list whose parts keep their element.
 * @param list - Where they are.
 * @param items - What it has to show, in order.
 * @param kept - The keys of those that stay even if they are not in `items`.
 */
export function patchList(
  list: Element,
  items: readonly Item[],
  kept: ReadonlySet<string>,
): void {
  const { activeElement } = document;
  const had = list.contains(activeElement);
  const name = had ? nameOf(activeElement) : null;
  const before = new Map<string, HTMLElement>();
  const wanted = new Set(items.map(({ key }) => key));
  for (const child of [...list.children] as HTMLElement[]) {
    const own = keyOf(child);
    if (wanted.has(own)) before.set(own, child);
    else if (!kept.has(own)) child.remove();
  }

  let place = list.firstElementChild;
  for (const { key, style, content } of items) {
    const element = before.get(key) ?? document.createElement("article");
    element.dataset.key = key;
    element.className = style;
    patch(element, content);
    place = nextPlace(place, wanted);
    if (place === element) place = element.nextElementSibling;
    else list.insertBefore(element, place);
  }

  if (!had || list.contains(document.activeElement)) return;
  const again = name === null ? undefined : controlOf(list, name);
  if (again === undefined) focusHeading(list);
  else again.focus({ preventScroll: true });
}
