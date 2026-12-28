/**
 * @file The only way HTML is made here. Every value that goes in a template is written as
 * text, unless it came out of another template.
 */

/** HTML that is safe to show: only `html` makes it. */
export class Html {
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }
}

/** What can go in a template. Nothing is written for null, undefined or false. */
export type Value =
  Html | string | number | false | null | undefined | readonly Value[];

const SPECIAL = /[&<>"'`]/gu;

/**
 * Writes a value for a template.
 * @param value - It.
 * @returns HTML where a text is only text, also inside a quoted attribute.
 */
function write(value: Value): string {
  if (value === null || value === undefined || value === false) return "";
  if (value instanceof Html) return value.text;
  if (typeof value === "object") return value.map(write).join("");

  return String(value).replaceAll(
    SPECIAL,
    (character) => `&#${character.codePointAt(0)};`,
  );
}

/**
 * Makes HTML from a template.
 * @param parts - What is written in the code.
 * @param values - What goes between, as text.
 * @returns It, safe to show.
 * @example html`<b>${"<i>"}</b>`.text // "<b>&#60;i&#62;</b>"
 */
export function html(parts: TemplateStringsArray, ...values: Value[]): Html {
  return new Html(
    parts.map((part, index) => part + write(values[index])).join(""),
  );
}

/**
 * Shows as code what a text has between backticks.
 * @param text - Anyone's.
 * @returns It, as HTML.
 * @example withCode("Corre `ls`").text // "Corre <code>ls</code>"
 */
export function withCode(text: string): Html {
  const pieces = text.split(/`([^`]+)`/u);

  return html`${pieces.map((piece, index) =>
    index % 2 === 1 ? html`<code>${piece}</code>` : piece,
  )}`;
}

/** The only sites the page links to. */
const SITES = ["github.com", "claude.ai"];

/**
 * Reads an address. `URL.canParse` needs Safari 17.
 * @param address - It.
 * @returns It in parts; null if it is not one.
 */
function parse(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

/**
 * Checks an address that came in the data.
 * @param address - It.
 * @returns It, or null if it is not a page of GitHub or Claude.
 * @example safeLink("javascript:alert(1)") // null
 */
export function safeLink(address: string | null): string | null {
  const url = parse(address ?? "");
  if (url === null) return null;
  const isKnown = url.protocol === "https:" && SITES.includes(url.host);

  return isKnown && url.username === "" && url.password === ""
    ? url.href
    : null;
}

/**
 * A link to another site, in another tab.
 * @param address - Where to.
 * @param label - What it says.
 * @param style - Its class.
 * @param about - The id of what it is for, if its label does not say it.
 * @returns It, or only the text if the address is not one of those sites.
 * @example link("https://github.com/acme/widgets/pull/8", "PR #8")
 */
export function link(
  address: string | null,
  label: string,
  style = "",
  about = "",
): Html {
  const href = safeLink(address);
  if (href === null) return html`${label}`;

  return html`<a
    class="${style}"
    href="${href}"
    target="_blank"
    rel="noopener noreferrer"
    data-do="link"
    data-on="${href}"
    ${about !== "" && html` aria-describedby="${about}"`}
    >${label}</a
  >`;
}
