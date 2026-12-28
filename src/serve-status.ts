/**
 * @file What `tailscale serve status --json` says: who holds each port of this computer.
 */
import { isObject } from "./json.js";
import { messages } from "./messages.js";

/** How a port is published. */
export type Scheme = "http" | "https";

/** Who holds a port: nobody, the panel, the panel under an older name, or something else. */
export type Holder =
  | { kind: "free" }
  | { kind: "panel" | "renamed"; scheme: Scheme }
  | { kind: "other"; what: string };

const texts = messages.link;

/**
 * The name of this computer, also when it is not connected.
 * @param status - What tailscale says.
 * @returns It, in lower case; empty if it does not say.
 * @example nameIn(status) // "mac.tail1.ts.net"
 */
export function nameIn(status: Record<string, unknown>): string {
  const { DNSName: name } = part(status, "Self");

  return typeof name === "string" ? name.toLowerCase().replace(/\.$/u, "") : "";
}

/**
 * The value of a key that has to be an object.
 * @param data - Where.
 * @param key - Which.
 * @returns It; an empty one if it is not there.
 */
function part(data: unknown, key: string): Record<string, unknown> {
  const value = isObject(data) ? data[key] : undefined;

  return isObject(value) ? value : {};
}

/**
 * Whether a value is a map whose entries are all as they should. One that is not there is.
 * @param value - It.
 * @param isEntry - Whether an entry is right.
 * @returns True if so.
 */
function isMapOf(value: unknown, isEntry: (one: unknown) => boolean): boolean {
  return (
    value === undefined ||
    value === null ||
    (isObject(value) && Object.values(value).every((one) => isEntry(one)))
  );
}

/**
 * Whether what is said of a port has the form that is known.
 * @param port - It.
 * @returns True if so.
 */
function isTcp(port: unknown): boolean {
  if (!isObject(port)) return false;
  const { HTTP: http, HTTPS: https, TCPForward: to } = port;

  return (
    ["undefined", "boolean"].includes(typeof http) &&
    ["undefined", "boolean"].includes(typeof https) &&
    ["undefined", "string"].includes(typeof to)
  );
}

/** What tailscale may say of what is published. */
const KNOWN = ["TCP", "Web", "Services", "AllowFunnel", "Foreground"];

/**
 * Whether what is published has the form that is known. If not, a port that looks free may
 * not be.
 * @param serve - What tailscale says.
 * @returns True if so.
 * @example isReadable({}) // true
 */
export function isReadable(serve: unknown): boolean {
  if (!isObject(serve)) return false;
  const keys = Object.keys(serve);
  if (keys.length > 0 && !keys.some((key) => KNOWN.includes(key))) return false;

  return (
    isMapOf(serve.TCP, isTcp) &&
    isMapOf(
      serve.Web,
      (site) => isObject(site) && isMapOf(site.Handlers, isObject),
    ) &&
    isMapOf(serve.AllowFunnel, (value) => typeof value === "boolean") &&
    isMapOf(serve.Foreground, isReadable)
  );
}

/**
 * The entries of an object of `host:port` keys that are of a port.
 * @param data - It.
 * @param port - Which one is looked at.
 * @returns Them.
 */
function ofPort(
  data: Record<string, unknown>,
  port: number,
): Array<[string, unknown]> {
  return Object.entries(data).filter(([key]) => key.endsWith(`:${port}`));
}

/**
 * What a path of a published port leads to, if not to the panel.
 * @param path - It.
 * @param handler - What is said of it.
 * @param port - Which one is looked at.
 * @returns It, for the user; null if it leads to the panel.
 */
function strangerIn(
  path: string,
  handler: unknown,
  port: number,
): string | null {
  const { Proxy: proxy } = isObject(handler) ? handler : {};
  const own = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
  const isProxy = typeof proxy === "string";
  if (path === "/" && isProxy && own.includes(proxy)) return null;

  return isProxy ? proxy : texts.path(path);
}

/**
 * Who holds a port in what `tailscale serve status --json` gives.
 * @param serve - It, parsed.
 * @param port - Which one is looked at.
 * @param host - The name of this computer.
 * @returns It.
 * @example holderOf({}, 4790, "mac.tail1.ts.net").kind // "free"
 */
export function holderOf(
  serve: Record<string, unknown>,
  port: number,
  host: string,
): Holder {
  /**
   * Something that is not the panel.
   * @param what - It, for the user.
   * @returns The holder.
   */
  const other = (what: string): Holder => ({ kind: "other", what });
  const foreground = Object.values(part(serve, "Foreground"));
  for (const one of foreground) {
    const isThere =
      part(one, "TCP")[port] !== undefined ||
      ofPort(part(one, "Web"), port).length > 0;

    if (isThere) return other(texts.terminal);
  }

  const isFunnel = [serve, ...foreground].some((one) =>
    ofPort(part(one, "AllowFunnel"), port).some(([, value]) => value === true),
  );

  if (isFunnel) return other("Funnel");

  const tcp = part(serve, "TCP")[port];
  const sites = ofPort(part(serve, "Web"), port);
  const { HTTP: http, HTTPS: https, TCPForward: to } = isObject(tcp) ? tcp : {};
  if (typeof to === "string") return other(to);
  const paths = sites.flatMap(([, site]) =>
    Object.entries(part(site, "Handlers")),
  );

  for (const [path, handler] of paths) {
    const stranger = strangerIn(path, handler, port);
    if (stranger !== null) return other(stranger);
  }

  // NOTE: a name without its port serves nothing: it is left of a Mac that was renamed.
  if (tcp === undefined) return { kind: "free" };
  if ((http === true) === (https === true) || paths.length === 0) {
    return other(texts.unknownUse);
  }

  return {
    kind: namesIn(sites).includes(host) ? "panel" : "renamed",
    scheme: https === true ? "https" : "http",
  };
}

/**
 * The ports that lead to the same port of this computer and nowhere else, as the panel
 * publishes itself.
 * @param serve - What tailscale says, parsed.
 * @param host - The name of this computer.
 * @returns Them.
 * @example portsIn(serve, "mac.tail1.ts.net") // [{ port: 4790, scheme: "https" }]
 */
export function portsIn(
  serve: Record<string, unknown>,
  host: string,
): Array<{ port: number; scheme: Scheme }> {
  return Object.keys(part(serve, "TCP")).flatMap((key) => {
    const port = Number(key);
    const holder = holderOf(serve, port, host);

    return holder.kind === "panel" ? [{ port, scheme: holder.scheme }] : [];
  });
}

/**
 * The names of this computer that lead somewhere in a port.
 * @param sites - What is published in it.
 * @returns Them, in lower case.
 */
function namesIn(sites: Array<[string, unknown]>): string[] {
  return sites
    .filter(([, site]) => Object.keys(part(site, "Handlers")).length > 0)
    .map(([key]) => key.slice(0, key.lastIndexOf(":")).toLowerCase());
}

/**
 * The older names of this computer that have the panel in a port.
 * @param serve - What tailscale says, parsed.
 * @param port - Which one is looked at.
 * @param host - The name of now; empty if it is not known, and then none is told.
 * @returns Them.
 * @example oldNamesIn(serve, 4790, "mac.tail1.ts.net") // ["old-mac.tail1.ts.net"]
 */
export function oldNamesIn(
  serve: Record<string, unknown>,
  port: number,
  host: string,
): string[] {
  const own = ofPort(part(serve, "Web"), port).filter(([, site]) =>
    Object.entries(part(site, "Handlers")).every(
      ([path, handler]) => strangerIn(path, handler, port) === null,
    ),
  );

  return namesIn(own).filter((name) => host !== "" && name !== host);
}
