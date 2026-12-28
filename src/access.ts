/**
 * @file Who may use the panel. Its buttons open agents and delete folders, so a request passes
 * only if it comes from this computer or, through Tailscale, from its owner; and never from
 * the page of another site. Only the raw headers are looked at: node hides repeated ones.
 *
 * The limit: any program of this computer that reaches the port counts as local, also those of
 * another user, and there is no password. The panel is for a Mac with one user, whose programs
 * can already do all this without it. A program in a sandbox may reach the port and not the
 * rest: it could press any button, also start a topic in a repo that is already `free`, but
 * not make a repo `free`, which is only written in `board.json`.
 */
import type { IncomingMessage } from "node:http";

/** What decides who gets in. */
export interface AccessRules {
  /** The one the panel listens on, which is also the one Tailscale publishes. */
  port: number;
  /** The whole name of this computer in its tailnet, in lower case; null if not known. */
  tailnetHost: string | null;
  /** The login of its owner in Tailscale; null if not known, and then only this computer. */
  owner: string | null;
  /** How Tailscale publishes the panel; null if not known, and then only `https` counts. */
  scheme: "http" | "https" | null;
}

/** The part of a request that is looked at. */
type Asked = Pick<IncomingMessage, "method" | "rawHeaders">;

/** The names of this computer for itself. */
const LOCAL_NAMES = ["127.0.0.1", "localhost"];

/** What a proxy adds: a request that has it does not come straight from this computer. */
const PROXY_HEADER = /^(?:forwarded$|x-forwarded-|x-real-ip$|via$|tailscale-)/u;

/** Who Tailscale says is asking. It replaces the one a client may send. */
const LOGIN_HEADER = "tailscale-user-login";

/** What a browser says of where a request comes from, if it is not from another site. */
const OWN_SITE = ["same-origin", "none"];

/** The only type of body: a form of another site cannot send it. */
const JSON_TYPE = /^application\/json(?:\s*;|$)/iu;

/**
 * The names of the headers of a request, in lower case and with repeated ones.
 * @param request - It.
 * @returns Them.
 */
function namesOf(request: Asked): string[] {
  return request.rawHeaders
    .filter((_text, index) => index % 2 === 0)
    .map((name) => name.toLowerCase());
}

/**
 * Every value of a header.
 * @param request - Where it is.
 * @param wanted - Its name, in lower case.
 * @returns One for each time it was sent.
 */
function valuesOf(request: Asked, wanted: string): string[] {
  return namesOf(request).flatMap((name, index) =>
    name === wanted ? [request.rawHeaders[index * 2 + 1] ?? ""] : [],
  );
}

/**
 * The value of a header that has to be there once.
 * @param request - Where it is.
 * @param wanted - Its name, in lower case.
 * @returns It; null if it is missing or repeated.
 */
function onlyValue(request: Asked, wanted: string): string | null {
  const [value, ...others] = valuesOf(request, wanted);

  return value === undefined || others.length > 0 ? null : value;
}

/**
 * Whether a request names this computer as only itself does. It does not say that it may
 * pass: that is `isAllowed`.
 * @param request - It.
 * @param port - The one of the panel.
 * @returns True for `127.0.0.1` and `localhost` with that port.
 * @example isLocalHost(request, 4790)
 */
export function isLocalHost(request: Asked, port: number): boolean {
  const host = onlyValue(request, "host")?.toLowerCase();

  return LOCAL_NAMES.some((name) => host === `${name}:${port}`);
}

/**
 * Whether Tailscale says that a request is of the owner.
 * @param request - It.
 * @param rules - Who that is and how this computer is called.
 * @returns False if any of it is not known.
 */
function isOwner(request: Asked, rules: AccessRules): boolean {
  const { port, tailnetHost, owner } = rules;
  if (!tailnetHost || !owner) return false;
  const host = onlyValue(request, "host")?.toLowerCase();
  const names = [tailnetHost, tailnetHost.split(".")[0]];

  return (
    names.some((name) => host === `${name}:${port}`) &&
    onlyValue(request, LOGIN_HEADER) === owner
  );
}

/**
 * Whether a request is not of the page of another site.
 * @param request - It.
 * @param scheme - The one of the page of the panel, where the request came from.
 * @returns True also if it says nothing of it, as when an address is typed.
 */
function isOwnPage(request: Asked, scheme: "http" | "https"): boolean {
  const own = `${scheme}://${onlyValue(request, "host")?.toLowerCase()}`;

  return (
    valuesOf(request, "origin").every((origin) => origin === own) &&
    valuesOf(request, "sec-fetch-site").every((site) => OWN_SITE.includes(site))
  );
}

/**
 * Whether a request may be answered. One that changes something also has to say that it comes
 * from the page of the panel, and to carry JSON.
 * @param request - It.
 * @param rules - The port, who the owner is and how it is published.
 * @returns False in any doubt.
 * @example isAllowed(request, { port: 4790, tailnetHost: null, owner: null, scheme: null })
 */
export function isAllowed(request: Asked, rules: AccessRules): boolean {
  const isLocal = isLocalHost(request, rules.port);
  const isKnown = isLocal
    ? !namesOf(request).some((name) => PROXY_HEADER.test(name))
    : isOwner(request, rules);

  const scheme = isLocal ? "http" : (rules.scheme ?? "https");
  if (!isKnown || !isOwnPage(request, scheme)) return false;
  if (request.method !== "POST") return true;

  return (
    onlyValue(request, "origin") !== null &&
    JSON_TYPE.test(onlyValue(request, "content-type") ?? "")
  );
}
