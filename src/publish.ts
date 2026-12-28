/**
 * @file Publishes the panel in the tailnet with `tailscale serve`, in its own port, and takes
 * it away. What else is published there belongs to the person: a port that leads to anything
 * but the panel is told and never touched. It never uses `funnel` nor `serve reset`.
 */
import { isObject } from "./json.js";
import { messages } from "./messages.js";
import type { Programs } from "./programs.js";
import { run, type Ran } from "./run.js";
import { identityOf } from "./tailscale.js";

/** The panel cannot be published; the message is for the user. */
export class LinkError extends Error {}

/** Who holds a port: nobody, the panel, the panel under an older name, or something else. */
type Holder =
  { kind: "free" | "panel" | "renamed" } | { kind: "other"; what: string };

const READ_LIMITS = { timeoutMs: 5000, maxBytes: 16_000_000 };

/** For a change: tailscale waits if the tailnet has to allow it first. */
const CHANGE_LIMITS = { timeoutMs: 15_000, maxBytes: 1_000_000 };

/** Where tailscale sends to allow publishing. */
const ALLOW_URL = /https:\/\/login\.tailscale\.com\/\S+/u;

const texts = messages.link;

/**
 * Runs tailscale.
 * @param programs - How to find it.
 * @param args - Its arguments.
 * @param limits - For how long and how much.
 * @returns How it ended.
 * @throws LinkError if it is not installed.
 */
async function tailscale(
  programs: Programs,
  args: string[],
  limits: typeof READ_LIMITS,
): Promise<Ran> {
  const file = programs.find("tailscale");
  if (file === null) throw new LinkError(texts.missing);

  return run(file, args, { cwd: "/", env: programs.env, ...limits });
}

/**
 * Asks tailscale for something in JSON.
 * @param programs - How to find it.
 * @param args - What to ask.
 * @returns It; an empty object if it says nothing.
 * @throws LinkError if it does not answer.
 */
async function ask(
  programs: Programs,
  args: string[],
): Promise<Record<string, unknown>> {
  const { code, stdout } = await tailscale(programs, args, READ_LIMITS);
  try {
    const data: unknown = code === 0 ? JSON.parse(stdout) : undefined;
    if (data === null) return {};
    if (isObject(data)) return data;
  } catch {
    // NOTE: what is not JSON is no answer either.
  }

  throw new LinkError(texts.silent);
}

/**
 * The whole name of this computer in its tailnet.
 * @param programs - How to find tailscale.
 * @returns It.
 * @throws LinkError if it is not connected, or has no owner who could get in.
 */
async function hostOf(programs: Programs): Promise<string> {
  const status = await ask(programs, ["status", "--json"]);
  const state = status.BackendState;
  if (state === "Stopped") throw new LinkError(texts.stopped);
  if (state === "NeedsLogin") throw new LinkError(texts.loggedOut);
  if (state !== "Running") throw new LinkError(texts.notReady);
  const identity = identityOf(status);
  if (identity === null) throw new LinkError(texts.noOwner);

  return identity.tailnetHost;
}

/**
 * The name of this computer, also when it is not connected.
 * @param status - What tailscale says.
 * @returns It, in lower case; empty if it does not say.
 */
function nameIn(status: Record<string, unknown>): string {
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
 */
function isReadable(serve: unknown): boolean {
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
 */
function holderOf(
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
  if (https === true) return other("HTTPS");
  const paths = sites.flatMap(([, site]) =>
    Object.entries(part(site, "Handlers")),
  );

  for (const [path, handler] of paths) {
    const stranger = strangerIn(path, handler, port);
    if (stranger !== null) return other(stranger);
  }

  // NOTE: a name without its port serves nothing: it is left of a Mac that was renamed.
  if (tcp === undefined) return { kind: "free" };
  if (http !== true || paths.length === 0) return other(texts.unknownUse);

  return { kind: namesIn(sites).includes(host) ? "panel" : "renamed" };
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
 * Asks what is published.
 * @param programs - How to find tailscale.
 * @returns It.
 * @throws LinkError if tailscale does not answer, or in a form that is not known.
 */
async function published(programs: Programs): Promise<Record<string, unknown>> {
  const serve = await ask(programs, ["serve", "status", "--json"]);
  if (!isReadable(serve)) throw new LinkError(texts.unreadable);

  return serve;
}

/**
 * Asks who holds a port.
 * @param port - It.
 * @param programs - How to find tailscale.
 * @param host - The name of this computer.
 * @returns It.
 * @throws LinkError if tailscale does not answer.
 */
async function look(
  port: number,
  programs: Programs,
  host: string,
): Promise<Holder> {
  return holderOf(await published(programs), port, host);
}

/**
 * Changes what is published.
 * @param programs - How to find tailscale.
 * @param args - What to change.
 * @throws LinkError with what tailscale says, if it does not do it.
 */
async function change(programs: Programs, args: string[]): Promise<void> {
  const ran = await tailscale(programs, args, CHANGE_LIMITS);
  if (ran.code === 0) return;
  const written = `${ran.stderr}\n${ran.stdout}`;
  const [allow] = ALLOW_URL.exec(written) ?? [];
  if (allow !== undefined) throw new LinkError(texts.notAllowed(allow));
  const reason = written.split("\n").find((line) => line.trim() !== "");
  throw new LinkError(texts.failed(reason?.trim() ?? ""));
}

/**
 * The address of the panel in the tailnet, if it is published now.
 * @param port - The port of the panel.
 * @param programs - How to find tailscale.
 * @returns It; null if it is not.
 * @throws LinkError if tailscale does not answer or is not connected.
 * @example await linkNow(4790, programs) // "http://mac.tail1.ts.net:4790"
 */
export async function linkNow(
  port: number,
  programs: Programs,
): Promise<string | null> {
  const host = await hostOf(programs);
  const { kind } = await look(port, programs, host);

  return kind === "panel" ? `http://${host}:${port}` : null;
}

/**
 * Publishes the panel in the same port it listens on, unless it already is.
 * @param port - Where the panel listens.
 * @param programs - How to find tailscale.
 * @returns The address, once tailscale confirms it.
 * @throws LinkError if something else uses the port, which stays as it is, or it cannot.
 * @example await publish(4790, programs) // "http://mac.tail1.ts.net:4790"
 */
export async function publish(
  port: number,
  programs: Programs,
): Promise<string> {
  const host = await hostOf(programs);
  const link = `http://${host}:${port}`;
  const holder = await look(port, programs, host);
  if (holder.kind === "panel") return link;
  if (holder.kind === "other") {
    throw new LinkError(texts.used(port, holder.what));
  }

  await change(programs, ["serve", "--bg", "--http", `${port}`, `${port}`]);
  const { kind } = await look(port, programs, host);
  if (kind !== "panel") throw new LinkError(texts.notKept(port));

  return link;
}

/**
 * Stops publishing the panel. Any other port stays.
 * @param port - Where the panel listens.
 * @param programs - How to find tailscale.
 * @returns `none` if the port was free; `other` if it leads to something else and `renamed`
 *   if only an older name of this computer leads to the panel. Both stay: tailscale only
 *   removes those of the name of now.
 * @throws LinkError if tailscale does not answer or does not do it.
 * @example await unpublish(4790, programs) // "removed"
 */
export async function unpublish(
  port: number,
  programs: Programs,
): Promise<"removed" | "none" | "other" | "renamed"> {
  const host = nameIn(await ask(programs, ["status", "--json"]));
  if (host === "") throw new LinkError(texts.loggedOut);
  const { kind } = await look(port, programs, host);
  if (kind === "free") return "none";
  if (kind !== "panel") return kind;
  await change(programs, ["serve", `--http=${port}`, "off"]);
  const after = await look(port, programs, host);
  if (after.kind !== "free") throw new LinkError(texts.stillThere(port));

  return "removed";
}

/**
 * The older names of this computer that still have the panel in a port.
 * @param port - Where the panel listens.
 * @param programs - How to find tailscale.
 * @returns Them.
 * @throws LinkError if tailscale does not answer.
 * @example await oldNames(4790, programs) // ["old-mac.tail1.ts.net"]
 */
export async function oldNames(
  port: number,
  programs: Programs,
): Promise<string[]> {
  const host = nameIn(await ask(programs, ["status", "--json"]));
  const sites = ofPort(part(await published(programs), "Web"), port);
  const own = sites.filter(([, site]) =>
    Object.entries(part(site, "Handlers")).every(
      ([path, handler]) => strangerIn(path, handler, port) === null,
    ),
  );

  return namesIn(own).filter((name) => host !== "" && name !== host);
}
