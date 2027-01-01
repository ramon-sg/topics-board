/**
 * @file The server of the panel: which address does what. Every request passes first through
 * `isAllowed`, and it only listens on this computer.
 */
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { isAllowed, isLocalHost } from "./access.js";
import { Actions, type ActionName, type ActionTools } from "./actions.js";
import type { Card } from "./board.js";
import { listWorkspaces } from "./cmux.js";
import { ConfigError, homeOf, readConfig, updateConfig } from "./config.js";
import { DecisionReader } from "./decisions.js";
import { Events, type EventTimes } from "./events.js";
import { NAME } from "./health.js";
import {
  HttpError,
  readJson,
  refuseRaw,
  send,
  sendError,
  sendJson,
  STATUS,
} from "./http.js";
import { keptRepos } from "./kept-repos.js";
import { LinkKeeper } from "./link-keeper.js";
import { messages } from "./messages.js";
import { withoutPaths } from "./problems.js";
import { programsOf, type Programs } from "./programs.js";
import { Reader, type ReaderTimes, type Sources } from "./reader.js";
import { Pages } from "./repo-page.js";
import { readRepo } from "./repos.js";
import { readSessions, sessionsFolder } from "./sessions.js";
import { changeOf } from "./settings.js";
import { keptStarts, Starting } from "./starting.js";
import { Owner } from "./tailscale.js";
import { readCheckouts } from "./worktrees.js";

/** What the panel is started with. */
export interface PanelOptions {
  /** Where the settings, the home and the programs are. */
  env: NodeJS.ProcessEnv;
  port: number;
  version: string;
  programs?: Programs;
  /** What to read from, for what is not read as usual. */
  sources?: Partial<Sources>;
  /** What the actions use, for what is not as usual. */
  tools?: Pick<ActionTools, "open" | "close" | "closePreview">;
  readerTimes?: ReaderTimes;
  eventTimes?: Partial<EventTimes>;
  /** How long an action is waited for when the panel ends. */
  stopMs?: number;
  log?: (line: string) => void;
  /** Whether not to publish it in Tailscale, whatever the settings say. */
  isLocal?: boolean;
  /** Called with its address in Tailscale, each time it gets one. */
  onLink?: (address: string) => void;
}

/** The panel, listening. */
export interface Panel {
  port: number;
  /** Ends it, after the actions that go on, if they do not take long. */
  stop: () => Promise<void>;
}

/** The only address where it listens. */
const ADDRESS = "127.0.0.1";

/** How long a request may take to arrive. */
const REQUEST_MS = 10_000;

/** How often the slow ones are looked for. */
const CHECK_MS = 5000;

/** The most connections at once. */
const MAX_CONNECTIONS = 200;

/**
 * How long an action is waited for when the panel ends: a close should not be cut in half.
 * The LaunchAgent gives it more than this.
 */
export const STOP_MS = 120_000;

/** The addresses of a topic. */
const TOPIC = /^\/api\/topics\/([^/]+)\/(decisions|start|resume|close)$/u;

const READING = ["GET", "HEAD"];
const WRITING = ["POST"];

/** One request and its answer. */
interface Exchange {
  request: IncomingMessage;
  response: ServerResponse;
}

/** An address: which methods it takes, and what each group of them does. */
interface Route {
  read?: () => Promise<void> | void;
  write?: () => Promise<void> | void;
}

/**
 * Refuses a method.
 * @param allowed - Those that can be used.
 * @returns The error.
 */
function notAllowed(allowed: string[]): HttpError {
  return new HttpError(STATUS.notAllowed, messages.server.notAllowed, {
    Allow: allowed.join(", "),
  });
}

/** Answers the requests. */
class Router {
  readonly #options: PanelOptions;

  readonly #home: string;

  readonly #pages: Pages;

  readonly #log: (line: string) => void;

  readonly #owner: Owner;

  readonly #reader: Reader;

  readonly #events: Events;

  readonly #actions: Actions;

  readonly #decisions: DecisionReader;

  /** Publishes the panel, if the settings ask for it. */
  readonly link: LinkKeeper;

  /** The one it listens on. */
  port = 0;

  #isStopping = false;

  constructor(options: PanelOptions) {
    const { env, programs = programsOf(env), log } = options;
    this.#options = options;
    this.#pages = new Pages(env);
    this.#home = homeOf(env);
    this.#log =
      log ??
      ((line) => {
        process.stderr.write(`${new Date().toISOString()} ${line}\n`);
      });

    this.#owner = new Owner(programs);
    void this.#owner.look();
    this.link = new LinkKeeper({
      config: () => readConfig(env),
      programs,
      log: this.#log,
      isLocal: options.isLocal === true,
      onChange: () => {
        this.#reader.publish();
        const address = this.link.current();
        if (address !== null) options.onLink?.(address);
      },
    });

    const folder = sessionsFolder(env);
    this.#reader = new Reader(
      {
        config: () => readConfig(env),
        repo: async (repo, path) => readRepo(repo, path, programs),
        checkouts: async (repos) => readCheckouts(repos, programs),
        sessions: () => readSessions(folder),
        workspaces: async () => listWorkspaces(programs),
        home: this.#home,
        link: () => this.link.current(),
        version: options.version,
        ...options.sources,
      },
      options.readerTimes,
      // NOTE: with 0 the port is another each time, so there is nothing to go on with.
      new Starting(
        Date.now,
        options.port === 0 ? null : keptStarts(env, options.port),
      ),
      options.port === 0 ? null : keptRepos(env, options.port, options.version),
    );

    this.#events = new Events(this.#reader, options.eventTimes);
    this.#decisions = new DecisionReader(programs);
    this.#actions = new Actions(
      this.#reader,
      { programs, sessionsFolder: folder, log: this.#log, ...options.tools },
      this.#home,
    );
  }

  /**
   * Answers a request, whatever happens.
   * @param exchange - It.
   */
  async answer(exchange: Exchange): Promise<void> {
    const { request, response } = exchange;
    try {
      if (!(await this.#isAllowed(request))) {
        throw new HttpError(STATUS.forbidden, messages.server.forbidden);
      }

      await this.#route(exchange);
    } catch (error) {
      if (response.headersSent) {
        response.destroy();

        return;
      }

      sendError(request, response, this.#errorOf(error));
    }
  }

  /**
   * Ends the notices and takes no more actions.
   * @returns When the ones that go on end, or have taken too long.
   */
  async stop(): Promise<void> {
    this.#isStopping = true;
    this.link.stop();
    this.#events.close();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.#actions.stop(),
      new Promise((resolve) => {
        timer = setTimeout(resolve, this.#options.stopMs ?? STOP_MS);
      }),
    ]);

    clearTimeout(timer);
    for (const what of this.#actions.running()) {
      this.#log(`${what}: still running, the panel ends without it`);
    }

    // NOTE: so the answers of those actions are written before their connections end.
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  }

  /**
   * Whether a request may be answered. If it does not come from this computer, what is known
   * of Tailscale has to be recent; if it does not fit, that is asked again: it may have started
   * later.
   * @param request - It.
   * @returns False if not.
   */
  async #isAllowed(request: IncomingMessage): Promise<boolean> {
    const { port } = this;
    if (isLocalHost(request, port)) {
      const nobody = { tailnetHost: null, owner: null, scheme: null };

      return isAllowed(request, { port, ...nobody });
    }

    const known = await this.#owner.current();
    // NOTE: `link` in a terminal may have made it `https` since it was last asked.
    if (this.link.scheme() === "http" && request.headers.origin !== undefined) {
      await this.link.look(port);
    }

    const scheme = this.link.scheme();
    if (isAllowed(request, { port, ...known, scheme })) return true;
    await Promise.all([this.#owner.look(), this.link.look(port)]);

    return isAllowed(request, {
      port,
      ...this.#owner.known(),
      scheme: this.link.scheme(),
    });
  }

  /**
   * What to answer for something that was thrown.
   * @param error - It.
   * @returns An error whose text is for the user. Any other is told in the log only.
   */
  #errorOf(error: unknown): HttpError {
    if (error instanceof HttpError) return error;
    if (error instanceof ConfigError) {
      const text = withoutPaths(error.message, this.#home);

      return new HttpError(STATUS.failed, text);
    }

    const name = error instanceof Error ? error.name : typeof error;
    const { code } = (error ?? {}) as NodeJS.ErrnoException;
    this.#log(`error: ${name} ${code ?? ""}`.trimEnd());

    return new HttpError(STATUS.failed, messages.server.failed);
  }

  /**
   * Does what an address and a method ask.
   * @param exchange - The request.
   * @throws HttpError if there is no such address or it does not take that method.
   */
  async #route(exchange: Exchange): Promise<void> {
    const { method = "" } = exchange.request;
    if (![...READING, ...WRITING].includes(method)) {
      throw notAllowed([...READING, ...WRITING]);
    }

    const [path = "", query = ""] = (exchange.request.url ?? "").split("?", 2);
    const route = this.#find(path, exchange, new URLSearchParams(query));
    if (route === null) {
      throw new HttpError(STATUS.notFound, messages.server.notFound);
    }

    const run = READING.includes(method) ? route.read : route.write;
    if (run === undefined) {
      throw notAllowed([
        ...(route.read === undefined ? [] : READING),
        ...(route.write === undefined ? [] : WRITING),
      ]);
    }

    await run();
  }

  /**
   * Finds what an address does.
   * @param path - It, without what follows `?`.
   * @param exchange - The request.
   * @param query - What follows `?`.
   * @returns Null if there is no such address.
   */
  #find(
    path: string,
    exchange: Exchange,
    query: URLSearchParams,
  ): Route | null {
    const { request, response } = exchange;
    const file = this.#pages.find(path, query.get("repo"));
    if (file !== null) {
      const headers = { "Cache-Control": "no-cache" };

      return { read: () => send(request, response, { ...file, headers }) };
    }

    const [, encoded, what] = TOPIC.exec(path) ?? [];
    if (encoded !== undefined) return this.#topic(encoded, what, exchange);

    switch (path) {
      case "/api/health":
        return {
          read: () =>
            sendJson(request, response, {
              ok: true,
              name: NAME,
              version: this.#options.version,
            }),
        };
      case "/api/board":
        return {
          read: async () =>
            sendJson(request, response, await this.#reader.current()),
        };
      case "/api/refresh":
        return {
          write: async () => {
            await readJson(request);
            sendJson(request, response, await this.#reader.current(0));
          },
        };
      case "/api/events":
        return {
          read: () => {
            const isQuiet = query.get("quiet") === "1";
            this.#events.add(request, response, isQuiet);
          },
        };
      case "/api/config":
        return { write: async () => this.#configure(exchange) };
      default:
        return null;
    }
  }

  /**
   * What an address of a topic does.
   * @param encoded - Its key, as it came.
   * @param what - The last part of the address.
   * @param exchange - The request.
   * @returns It.
   */
  #topic(
    encoded: string,
    what: string | undefined,
    exchange: Exchange,
  ): Route | null {
    const { request, response } = exchange;
    if (what === "decisions") {
      return {
        read: async () => {
          const card = await this.#card(encoded);
          const input = this.#reader.input();
          if (input === null) throw new Error("nothing was read");
          const decisions = await this.#decisions.of(card, input);
          sendJson(request, response, decisions);
        },
      };
    }

    const name = (["start", "resume", "close"] as const).find(
      (known) => known === what,
    );

    if (name === undefined) return null;

    return {
      write: async () => this.#act(name, encoded, exchange),
      ...(name === "close" && {
        read: async () => {
          const card = await this.#card(encoded);
          sendJson(request, response, await this.#actions.preview(card));
        },
      }),
    };
  }

  /**
   * The topic an address names.
   * @param encoded - Its key, as it came.
   * @returns Its card. If nothing was read yet, it is read now.
   * @throws HttpError if there is none.
   */
  async #card(encoded: string): Promise<Card> {
    let key: string;
    try {
      key = decodeURIComponent(encoded);
    } catch {
      throw new HttpError(STATUS.notFound, messages.server.unknownTopic);
    }

    if (this.#reader.last() === null) await this.#reader.current();
    const card = this.#reader.card(key);
    if (card === undefined) {
      throw new HttpError(STATUS.notFound, messages.server.unknownTopic);
    }

    return card;
  }

  /**
   * Refuses to change anything while the panel ends.
   * @throws HttpError if it does.
   */
  #assertRunning(): void {
    if (this.#isStopping) {
      throw new HttpError(STATUS.unavailable, messages.server.stopping);
    }
  }

  /**
   * Does something with a topic and answers what happened.
   * @param name - What.
   * @param encoded - The key of the topic, as it came.
   * @param exchange - The request.
   */
  async #act(
    name: ActionName,
    encoded: string,
    exchange: Exchange,
  ): Promise<void> {
    const { request, response } = exchange;
    await readJson(request);
    const card = await this.#card(encoded);
    this.#assertRunning();
    const answer = await this.#actions.run(name, card);
    // NOTE: it was waiting for another one when the panel was told to end.
    if (answer.reason === "stopping") this.#assertRunning();
    const status = answer.reason === "error" ? STATUS.failed : STATUS.conflict;
    sendJson(request, response, answer, answer.ok ? STATUS.ok : status);
  }

  /**
   * Changes the settings.
   * @param exchange - The request.
   * @throws HttpError if it asks for something that cannot be changed from the page.
   */
  async #configure(exchange: Exchange): Promise<void> {
    const { request, response } = exchange;
    const { env } = this.#options;
    const body = await readJson(request);
    this.#assertRunning();
    const change = changeOf(body);
    this.#reader.showConfig(await updateConfig(env, change));
    this.#reader.readSoon(true);
    this.#log(`config ${Object.keys(change).join(",")}: ok`);
    const { saved } = messages.server;
    sendJson(request, response, { ok: true, reason: null, message: saved });
  }
}

/**
 * Listens on this computer only.
 * @param server - What answers the requests.
 * @param port - On this port and no other; 0 is any that is free.
 * @returns Where it ended up listening.
 * @throws Error if it cannot, as with a port that is taken.
 */
async function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host: ADDRESS, exclusive: true }, () => {
      server.off("error", reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

/**
 * Starts the panel.
 * @param options - Where things are and on which port.
 * @returns It, listening.
 * @throws Error if it cannot listen, with the code of the system.
 * @example const panel = await startPanel({ env: process.env, port: 4790, version })
 */
export async function startPanel(options: PanelOptions): Promise<Panel> {
  const router = new Router(options);
  // NOTE: node would answer a request without `Host` by itself, without the safe headers.
  const server = createServer(
    { requireHostHeader: false, connectionsCheckingInterval: CHECK_MS },
    (request, response) => void router.answer({ request, response }),
  );

  server.requestTimeout = REQUEST_MS;
  server.headersTimeout = REQUEST_MS;
  server.maxConnections = MAX_CONNECTIONS;
  server.on("clientError", (_error, socket) => refuseRaw(socket));
  server.on("checkExpectation", (request, response) => {
    void router.answer({ request, response });
  });

  router.port = await listen(server, options.port);
  router.link.start(router.port);

  return {
    port: router.port,
    stop: async () => {
      const closed = new Promise<void>((resolve) => {
        server.close(() => resolve());
      });

      await router.stop();
      server.closeAllConnections();
      await closed;
    },
  };
}
