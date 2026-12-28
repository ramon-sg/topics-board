/**
 * @file Publishes the panel in the tailnet with `tailscale serve`, in its own port, and takes
 * it away. What else is published there belongs to the person: a port that leads to anything
 * but the panel is told and never touched. It never uses `funnel` nor `serve reset`.
 */
import { isObject } from "./json.js";
import { messages } from "./messages.js";
import { notePort } from "./noted-ports.js";
import type { Programs } from "./programs.js";
import { run, type Ran } from "./run.js";
import {
  holderOf,
  isReadable,
  nameIn,
  oldNamesIn,
  portsIn,
  type Holder,
  type Scheme,
} from "./serve-status.js";
import { identityOf } from "./tailscale.js";

/** The panel cannot be published; the message is for the user. */
export class LinkError extends Error {}

const READ_LIMITS = { timeoutMs: 5000, maxBytes: 16_000_000 };

/** For a change: tailscale waits if the tailnet has to allow it first. */
const CHANGE_LIMITS = { timeoutMs: 15_000, maxBytes: 1_000_000 };

/** How the panel is published. */
export interface PublishOptions {
  /** Whether one that has `http` may become `https`; true unless said. */
  maySecure?: boolean;
  /** Gets why it stays with `http` when it could not become `https`, for the user. */
  onNotSecured?: (reason: string) => void;
}

/** This computer in its tailnet. */
interface Here {
  host: string;
  /** Whether Tailscale gives it certificates, so it can have `https`. */
  isCertified: boolean;
}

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
 * This computer in its tailnet.
 * @param programs - How to find tailscale.
 * @returns It.
 * @throws LinkError if it is not connected, or has no owner who could get in.
 */
async function hereOf(programs: Programs): Promise<Here> {
  const status = await ask(programs, ["status", "--json"]);
  const state = status.BackendState;
  if (state === "Stopped") throw new LinkError(texts.stopped);
  if (state === "NeedsLogin") throw new LinkError(texts.loggedOut);
  if (state !== "Running") throw new LinkError(texts.notReady);
  const identity = identityOf(status);
  if (identity === null) throw new LinkError(texts.noOwner);

  const { tailnetHost: host } = identity;
  const { CertDomains: names } = status;

  return {
    host,
    isCertified:
      Array.isArray(names) &&
      names.some((name) => String(name).toLowerCase() === host),
  };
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
 * @example await linkNow(4790, programs) // "https://mac.tail1.ts.net:4790"
 */
export async function linkNow(
  port: number,
  programs: Programs,
): Promise<string | null> {
  const { host } = await hereOf(programs);
  const holder = await look(port, programs, host);

  return holder.kind === "panel" ? `${holder.scheme}://${host}:${port}` : null;
}

/**
 * Publishes a free port, or one that only has an older name.
 * @param port - Where the panel listens.
 * @param programs - How to find tailscale.
 * @param host - The name of this computer.
 * @param scheme - How.
 * @throws LinkError if it cannot, or tailscale does not confirm it.
 */
async function add(
  port: number,
  programs: Programs,
  host: string,
  scheme: Scheme,
): Promise<void> {
  const args = ["serve", "--bg", `--${scheme}`, `${port}`, `${port}`];
  await change(programs, args);
  const holder = await look(port, programs, host);
  if (holder.kind !== "panel" || holder.scheme !== scheme) {
    throw new LinkError(texts.notKept(port));
  }
}

/**
 * Takes the name of now away from a port of the panel.
 * @param port - Where the panel listens.
 * @param programs - How to find tailscale.
 * @param scheme - How it is published.
 * @throws LinkError if tailscale does not do it.
 */
async function takeAway(
  port: number,
  programs: Programs,
  scheme: Scheme,
): Promise<void> {
  await change(programs, ["serve", `--${scheme}=${port}`, "off"]);
}

/**
 * Changes the panel from `http` to `https`: a port is only of one kind, so it is taken away
 * first.
 * @param port - Where the panel listens.
 * @param programs - How to find tailscale.
 * @param host - The name of this computer.
 * @returns Null if it is done; if not, why, once it is with `http` again.
 * @throws LinkError if it is not published in any way.
 */
async function secure(
  port: number,
  programs: Programs,
  host: string,
): Promise<string | null> {
  try {
    await takeAway(port, programs, "http");
    await add(port, programs, host, "https");

    return null;
  } catch (error) {
    if (!(error instanceof LinkError)) throw error;
    const holder = await look(port, programs, host);
    if (holder.kind === "other") {
      throw new LinkError(texts.used(port, holder.what));
    }

    // NOTE: it may have done it after all, only too late.
    if (holder.kind === "panel" && holder.scheme === "https") return null;
    if (holder.kind !== "panel") await add(port, programs, host, "http");

    return error.message;
  }
}

/**
 * Publishes the panel in the same port it listens on, unless it already is: with `https` if
 * this computer has certificates. One that has `https` never goes back to `http`.
 * @param port - Where the panel listens.
 * @param programs - How to find tailscale.
 * @param options - What to do with one that has `http`.
 * @returns The address, once tailscale confirms it.
 * @throws LinkError if something else uses the port, which stays as it is, or it cannot.
 * @example await publish(4790, programs) // "https://mac.tail1.ts.net:4790"
 */
export async function publish(
  port: number,
  programs: Programs,
  options: PublishOptions = {},
): Promise<string> {
  const { maySecure = true, onNotSecured } = options;
  const { host, isCertified } = await hereOf(programs);
  const holder = await look(port, programs, host);
  if (holder.kind === "other") {
    throw new LinkError(texts.used(port, holder.what));
  }

  let scheme: Scheme = isCertified ? "https" : "http";
  // NOTE: what an older name left says the kind of the port.
  if (holder.kind !== "free") ({ scheme } = holder);
  if (holder.kind !== "panel") {
    await add(port, programs, host, scheme);
    notePort(port, true, programs.env);
  }

  if (scheme === "http" && isCertified && maySecure) {
    const problem = await secure(port, programs, host);
    if (problem === null) scheme = "https";
    else onNotSecured?.(texts.notSecured(problem));
  }

  return `${scheme}://${host}:${port}`;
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
  const holder = await look(port, programs, host);
  if (holder.kind === "free") return "none";
  if (holder.kind !== "panel") return holder.kind;
  await takeAway(port, programs, holder.scheme);
  const after = await look(port, programs, host);
  if (after.kind !== "free") throw new LinkError(texts.stillThere(port));
  notePort(port, false, programs.env);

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

  return oldNamesIn(await published(programs), port, host);
}

/**
 * The ports of this computer published as the panel does: each leads to itself.
 * @param programs - How to find tailscale.
 * @returns Them, also those a person published in the same way.
 * @throws LinkError if tailscale does not answer.
 * @example await publishedPorts(programs) // [{ port: 4790, scheme: "https" }]
 */
export async function publishedPorts(
  programs: Programs,
): Promise<ReturnType<typeof portsIn>> {
  const host = nameIn(await ask(programs, ["status", "--json"]));

  return portsIn(await published(programs), host);
}
