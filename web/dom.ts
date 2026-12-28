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
 * Whether a piece of the page can turn into another. A control never turns into a different
 * one: the focus would go on in something else.
 * @param old - What is on the page.
 * @param next - What has to be.
 * @returns True if so.
 */
function canTurn(old: Node, next: Node): boolean {
  if (old.nodeName !== next.nodeName) return false;
  if (!(old instanceof Element && next instanceof Element)) return true;

  return old.id === next.id && nameOf(old) === nameOf(next);
}

/**
 * Makes a piece of the page like another, touching only what is different.
 * @param old - What is on the page.
 * @param next - What has to be.
 */
function turn(old: Node, next: Node): void {
  if (old.isEqualNode(next)) return;
  if (!(old instanceof Element && next instanceof Element)) {
    old.nodeValue = next.nodeValue;

    return;
  }

  for (const name of old.getAttributeNames()) {
    if (!next.hasAttribute(name)) old.removeAttribute(name);
  }

  for (const { name, value } of next.attributes) {
    if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  }

  turnChildren(old, next);
}

/**
 * Makes what an element has like what another has. What is the same at the start and at the end
 * is not touched, so something new in the middle moves nothing.
 * @param element - It.
 * @param next - The other.
 */
function turnChildren(element: Element, next: ParentNode & Node): void {
  const before = [...element.childNodes];
  const after = [...next.childNodes];
  const shortest = Math.min(before.length, after.length);

  /**
   * Whether both have the same in a place.
   * @param index - Which; negative from the end.
   * @returns True if so.
   */
  const isSame = (index: number): boolean =>
    before.at(index)?.isEqualNode(after.at(index) ?? null) === true;

  let start = 0;
  while (start < shortest && isSame(start)) start += 1;
  let end = 0;
  while (end < shortest - start && isSame(-1 - end)) end += 1;
  const olds = before.slice(start, before.length - end);
  const news = after.slice(start, after.length - end);
  const place = before[before.length - end] ?? null;
  for (const [index, node] of news.entries()) {
    const old = olds[index];
    if (old === undefined) element.insertBefore(node, place);
    else if (canTurn(old, node)) turn(old, node);
    else element.replaceChild(node, old);
  }

  for (const old of olds.slice(news.length)) old.remove();
}

/**
 * Changes what an element shows, touching only what is different: what was selected and the
 * focus stay.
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
  const template = document.createElement("template");
  template.innerHTML = content.text;
  turnChildren(element, template.content);
  shown.set(element, content.text);
  if (!isInside || element.contains(document.activeElement)) return true;
  const again = name === null ? undefined : controlOf(element, name);
  if (again === undefined) focusHeading(element);
  else again.focus({ preventScroll: true });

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
