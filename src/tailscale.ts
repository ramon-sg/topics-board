/** @file Who this computer is in Tailscale: its name there and its owner. */
import { isObject } from "./json.js";
import type { Programs } from "./programs.js";
import { run } from "./run.js";

/** This computer and its owner. */
export interface Identity {
  /** Its whole name in the tailnet, in lower case and without the last dot. */
  tailnetHost: string;
  /** The login of its owner. */
  owner: string;
}

const LIMITS = { timeoutMs: 5000, maxBytes: 16_000_000 };

/** A whole name in a tailnet. */
const HOST = /^[a-z\d-]+(?:\.[a-z\d-]+)+$/u;

/** How long until it is asked again while it is not known, or a request does not fit. */
const RETRY_MS = 10_000;

/** How old what is known may be before it is asked again. */
const RENEW_MS = 300_000;

/** How old it may be if Tailscale does not answer; then nobody is known. */
const KEEP_MS = 3_600_000;

/**
 * Reads who this computer is in what `tailscale status --json` gives.
 * @param data - It, parsed.
 * @returns Null if it is not connected, or is tagged and so has no owner.
 * @example identityOf(JSON.parse(output))?.owner // "ana@example.com"
 */
export function identityOf(data: unknown): Identity | null {
  if (!isObject(data) || data.BackendState !== "Running") return null;
  const { Self: self, User: users } = data;
  if (!isObject(self) || !isObject(users)) return null;
  const { DNSName: name, Tags: tags, UserID: id } = self;
  if (Array.isArray(tags) && tags.length > 0) return null;
  const user =
    typeof id === "number" && Object.hasOwn(users, String(id))
      ? users[String(id)]
      : null;

  const owner = isObject(user) ? user.LoginName : null;
  const tailnetHost =
    typeof name === "string" ? name.toLowerCase().replace(/\.$/u, "") : "";

  // NOTE: a login has an `@`; what stands for the tagged devices has none.
  return typeof owner === "string" &&
    owner.includes("@") &&
    HOST.test(tailnetHost)
    ? { tailnetHost, owner }
    : null;
}

/** Knows who the owner is, and asks Tailscale again when it may have changed. */
export class Owner {
  readonly #programs: Programs;

  readonly #now: () => number;

  #identity: Identity | null = null;

  #askedAt = -Infinity;

  /** When Tailscale last answered. */
  #answeredAt = -Infinity;

  #asking: Promise<void> | null = null;

  readonly #limits: typeof LIMITS;

  constructor(
    programs: Programs,
    now: () => number = () => Date.now(),
    limits: typeof LIMITS = LIMITS,
  ) {
    this.#programs = programs;
    this.#now = now;
    this.#limits = limits;
  }

  /**
   * Who it is, as far as is known now.
   * @returns Both null if it is not known, or was not confirmed for too long.
   * @example owner.known().owner // "ana@example.com"
   */
  known(): { tailnetHost: string | null; owner: string | null } {
    const isKept = this.#now() - this.#answeredAt < KEEP_MS;

    return (
      (isKept ? this.#identity : null) ?? { tailnetHost: null, owner: null }
    );
  }

  /**
   * Who it is, asked again first if what is known is old.
   * @returns The same as `known`.
   * @example isAllowed(request, { port, ...(await owner.current()) })
   */
  async current(): Promise<ReturnType<Owner["known"]>> {
    if (this.#now() - this.#answeredAt >= RENEW_MS) await this.look();

    return this.known();
  }

  /**
   * Asks Tailscale, unless it was just asked. It never throws.
   * @returns When it is known, or there is nothing to wait for.
   * @example await owner.look()
   */
  async look(): Promise<void> {
    if (this.#asking !== null) return this.#asking;
    if (this.#now() - this.#askedAt < RETRY_MS) return undefined;
    this.#askedAt = this.#now();
    this.#asking = this.#ask();

    return this.#asking;
  }

  /** Asks Tailscale. If it does not answer, what was known stays. */
  async #ask(): Promise<void> {
    // NOTE: so it never ends before it is written down as going on, and stays there forever.
    await Promise.resolve();
    try {
      const file = this.#programs.find("tailscale");
      if (file === null) return;
      const { code, stdout } = await run(file, ["status", "--json"], {
        cwd: "/",
        env: this.#programs.env,
        ...this.#limits,
      });

      if (code !== 0) return;
      this.#identity = identityOf(JSON.parse(stdout));
      this.#answeredAt = this.#now();
    } catch {
      // NOTE: what is not JSON says nothing.
    } finally {
      this.#asking = null;
    }
  }
}
