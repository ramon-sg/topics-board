// The panel on a free port, over made-up data and false programs, and requests written by hand
// in a socket: `fetch` does not let a test choose `Host` nor repeat a header.
import { connect } from "node:net";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startPanel } from "../dist/server.js";
import { input, mac, topic } from "./fake-mac.mjs";

export const KEY = "acme/widgets:list";
export const TOPIC = `/api/topics/${encodeURIComponent(KEY)}`;

export const STATUS = {
  BackendState: "Running",
  Self: { DNSName: "Mac-Ana.tail1.ts.net.", UserID: 7 },
  User: {
    7: { LoginName: "ana@example.com" },
    8: { LoginName: "leo@example.com" },
  },
};

export const until = async (check, ms = 15_000) => {
  const limit = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > limit) throw new Error("it did not happen");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** Opens a socket and gives what comes; `end` settles when the other side closes. */
export function open(port, text) {
  const socket = connect(port, "127.0.0.1");
  const got = { text: "", socket };
  socket.on("data", (chunk) => (got.text += chunk));
  socket.on("error", () => {});
  got.end = new Promise((resolve) => socket.on("close", resolve));
  socket.write(text);
  return got;
}

export async function raw(port, start, headers = [], body = "") {
  const lines = [start, ...headers, "Connection: close"];
  const got = open(port, `${lines.join("\r\n")}\r\n\r\n${body}`);
  await got.end;
  const [head, ...rest] = got.text.split("\r\n\r\n");
  const [first, ...fields] = head.split("\r\n");
  return {
    status: Number(first.split(" ")[1]),
    headers: Object.fromEntries(
      fields.map((line) => {
        const at = line.indexOf(":");
        return [line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()];
      }),
    ),
    body: rest.join("\r\n\r\n"),
  };
}

export async function panel(context, options = {}) {
  // NOTE: these run in order: the panel ends before its folder is deleted.
  let end = () => {};
  context.after(() => end());
  const s = mac(context);
  const {
    topics = [topic("list")],
    status = STATUS,
    tailscaleSeconds = 0,
    ...more
  } = options;
  const env = {
    HOME: join(s.tmp, "home"),
    XDG_CONFIG_HOME: join(s.tmp, "config"),
    XDG_CACHE_HOME: join(s.tmp, "cache"),
  };
  const main = s.repo("widgets", "{}");
  const file = join(s.tmp, "config", "agent-kitchen", "board.json");
  mkdirSync(join(s.tmp, "config", "agent-kitchen"), { recursive: true });
  const setConfig = (data) => writeFileSync(file, JSON.stringify(data));
  setConfig({
    other: 1,
    repos: { "acme/widgets": { path: main, permissions: "free", note: "x" } },
  });

  const setTailscale = (data) =>
    writeFileSync(join(s.tmp, "tailscale.json"), JSON.stringify(data));
  setTailscale(status);
  const setServe = (data) =>
    writeFileSync(join(s.tmp, "serve.json"), JSON.stringify(data));
  setServe({});
  s.script(
    "tailscale",
    `sleep ${tailscaleSeconds}; echo "$@" >> "${s.tmp}/tailscale.log"; [ "$1" = serve ] && cat "${s.tmp}/serve.json" || cat "${s.tmp}/tailscale.json"`,
  );
  const find = (name) =>
    name === "tailscale" ? join(s.bin, name) : s.programs.find(name);

  const known = { topics, reads: 0, sessions: [], workspaces: [] };
  const log = [];
  const running = await startPanel({
    env,
    port: 0,
    version: "9.9.9",
    programs: { ...s.programs, find },
    log: (line) => log.push(line),
    ...more,
    sources: {
      repo: async () => {
        known.reads += 1;
        return input(known.topics).repos[0];
      },
      checkouts: async () => ({
        "acme/widgets": { path: main, worktrees: [] },
      }),
      sessions: () => known.sessions,
      workspaces: async () => ({
        answered: true,
        workspaces: known.workspaces,
      }),
      ...more.sources?.(known),
    },
  });
  end = () => running.stop();

  const { port } = running;
  const local = `Host: 127.0.0.1:${port}`;
  const own = `Origin: http://127.0.0.1:${port}`;
  const json = "Content-Type: application/json";
  const parsed = (answer) => ({ ...answer, json: JSON.parse(answer.body) });
  return {
    ...s,
    env,
    main,
    file,
    readFile: () => JSON.parse(readFileSync(file, "utf8")),
    setConfig,
    setTailscale,
    setServe,
    known,
    log,
    port,
    local,
    own,
    json,
    stop: running.stop,
    raw: (start, headers, body) =>
      raw(port, `${start} HTTP/1.1`, headers, body),
    get: async (path) =>
      parsed(await raw(port, `GET ${path} HTTP/1.1`, [local])),
    post: async (path, body = "{}", headers = [local, own]) =>
      parsed(
        await raw(
          port,
          `POST ${path} HTTP/1.1`,
          [...headers, json, `Content-Length: ${Buffer.byteLength(body)}`],
          body,
        ),
      ),
    watch: (query = "") =>
      open(port, `GET /api/events${query} HTTP/1.1\r\n${local}\r\n\r\n`),
  };
}

/** The states in what came of `/api/events`. */
export const boards = (text) =>
  [...text.matchAll(/^event: board\ndata: (.*)$/gmu)].map(([, data]) =>
    JSON.parse(data),
  );
