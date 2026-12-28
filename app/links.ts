/** @file Which addresses belong to the window, and where the others open. */

/** The scheme of the app's own page and of its button. */
export const SCHEME = "topics-board-app";

/** The host of the page that is shown while the panel does not answer. */
export const OFFLINE_HOST = "offline";

/** The host of the address that asks to start the panel. */
const START_HOST = "start";

/** Where the sessions of Claude Code are. */
const CLAUDE = { host: "claude.ai", folder: "/code/" };

/** An address that opens outside the window. */
export interface External {
  /** Whose it is. */
  opens: "claude" | "browser";
  url: string;
}

/**
 * Reads an address.
 * @param url - It.
 * @returns It; null if it is not one, or if it carries a user, which hides where it goes.
 */
function parse(url: string): URL | null {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);

  return parsed.username || parsed.password ? null : parsed;
}

/**
 * Whether an address is of the panel.
 * @param url - It.
 * @param port - The one of the panel.
 * @returns False for any other scheme, name or port.
 * @example isOwnUrl("http://127.0.0.1:4780/", 4780) // true
 */
export function isOwnUrl(url: string, port: number): boolean {
  const parsed = parse(url);

  return (
    parsed?.protocol === "http:" && parsed.host === `127.0.0.1:${String(port)}`
  );
}

/**
 * Where an address of outside opens.
 * @param url - It.
 * @returns Null for what is not `https`, which is not opened at all.
 * @example externalTarget("https://github.com/acme/widgets")?.opens // "browser"
 */
export function externalTarget(url: string): External | null {
  const parsed = parse(url);
  if (parsed?.protocol !== "https:") return null;
  const isClaude =
    parsed.host === CLAUDE.host && parsed.pathname.startsWith(CLAUDE.folder);

  return { opens: isClaude ? "claude" : "browser", url: parsed.href };
}

/**
 * Whether an address is the app's own page.
 * @param url - It.
 * @returns True if so.
 * @example isOffline("topics-board-app://offline/") // true
 */
export function isOffline(url: string): boolean {
  const parsed = parse(url);

  return parsed?.protocol === `${SCHEME}:` && parsed.host === OFFLINE_HOST;
}

/**
 * Whether going to an address asks to start the panel.
 * @param url - Where the window would go.
 * @param from - What it shows: only the app's own page may ask for it.
 * @returns True if so.
 * @example isStart("topics-board-app://start", "topics-board-app://offline/") // true
 */
export function isStart(url: string, from: string): boolean {
  const parsed = parse(url);

  return (
    parsed?.protocol === `${SCHEME}:` &&
    parsed.host === START_HOST &&
    isOffline(from)
  );
}
