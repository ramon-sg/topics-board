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

/** How long what is known is taken as good. */
const RENEW_MS = 300_000;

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

  #asking: Promise<void> | null = null;

  constructor(programs: Programs, now: () => number = () => Date.now()) {
    this.#programs = programs;
    this.#now = now;
  }

  /**
   * Who it is, as far as is known. What is old is asked again meanwhile.
   * @returns Both null if it is not known.
   * @example isAllowed(request, { port, ...owner.known() })
   */
  known(): { tailnetHost: string | null; owner: string | null } {
    if (this.#now() - this.#askedAt >= RENEW_MS) void this.look();

    return this.#identity ?? { tailnetHost: null, owner: null };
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
    try {
      const file = this.#programs.find("tailscale");
      if (file === null) return;
      const { code, stdout } = await run(file, ["status", "--json"], {
        cwd: "/",
        env: this.#programs.env,
        ...LIMITS,
      });

      if (code === 0) this.#identity = identityOf(JSON.parse(stdout));
    } catch {
      // NOTE: what is not JSON says nothing.
    } finally {
      this.#asking = null;
    }
  }
}
