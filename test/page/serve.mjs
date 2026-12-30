/**
 * @file Shows the page with invented data, to look at it while it is changed. It reads no
 * repo and opens and closes nothing: what the buttons do happens only in its memory.
 *
 *   npm run dev:page -- [--port <n>] [--scene usual|many|quiet|empty] [--link]
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { buildBoard } from "../../dist/board.js";
import { repoAt } from "../../dist/address.js";
import { readFiles } from "../../dist/files.js";
import { SAFE_HEADERS } from "../../dist/http.js";
import { decisionsOf, scenes, session } from "./data.mjs";

/** The one of the real panel, which may be open. */
const REAL_PORT = 4790;

const { values: options } = parseArgs({
  options: {
    port: { type: "string", default: "0" },
    scene: { type: "string", default: "usual" },
    link: { type: "boolean", default: false },
  },
});

const port = Number(options.port);
const scene = scenes[options.scene];
if (scene === undefined || !Number.isInteger(port) || port === REAL_PORT) {
  console.error(
    `Usa --scene ${Object.keys(scenes).join("|")} y un puerto que no sea ${REAL_PORT}.`,
  );
  process.exit(2);
}

const ACTION_MS = 1500;
const APPEARS_MS = 4000;
const BEAT_MS = 25_000;
const files = readFiles();
const { version } = createRequire(import.meta.url)("../../package.json");
const { repos, sessions } = scene(Date.now());
const topics = repos.flatMap((data) => data.topics ?? []);
const closed = new Set(["cuenta", "primer-local"]);
const starting = new Set();
const clients = new Set();
const settings = {
  slots: 10,
  port: REAL_PORT,
  terminal: "auto",
  tailscale: options.link,
  startAtLogin: false,
};

/**
 * The state, as the panel would give it.
 * @returns It.
 */
function stateNow() {
  const now = new Date();
  const known = Object.fromEntries(
    repos.map(({ repo }) => [repo, { path: `/demo/${repo}`, worktrees: [] }]),
  );

  for (const { id, repo, prs } of topics) {
    if (prs.length > 0 && !closed.has(id)) {
      const [{ branch }] = prs;
      known[repo].worktrees.push({ path: `/demo/${id}`, branch, lock: null });
    }
  }

  const config = {
    ...settings,
    repos: Object.fromEntries(
      repos.map(({ repo }) => [
        repo,
        { path: `/demo/${repo}`, permissions: "auto" },
      ]),
    ),
    repoProblems: {},
    names: repos.map(({ repo }) => repo),
    current: null,
  };

  return {
    ...buildBoard({
      repos,
      sessions,
      worktrees: known,
      workspaces: [],
      starting,
      config,
      now,
      home: "/home/ana",
    }),
    refreshing: false,
    settings,
    settingsProblem: null,
    names: config.names,
    current: null,
    version,
    repos: repos.map(({ repo, problem }, index) => ({
      repo,
      permissions: index === 1 ? "free" : "auto",
      readAt: problem === undefined ? now.toISOString() : null,
      stale: problem !== undefined,
    })),
    ...(options.link && { link: "https://mac-de-ana.ejemplo.ts.net:4790" }),
  };
}

/** Tells every open page. */
function tell() {
  for (const client of clients) {
    client.write(`event: board\ndata: ${JSON.stringify(stateNow())}\n\n`);
  }
}

/**
 * Does with a topic what a button asks, in memory.
 * @param action - What.
 * @param key - The key of the topic.
 * @returns What the panel would answer.
 */
function act(action, key) {
  const topic = topics.find(({ id }) => key.endsWith(`:${id}`));
  const { id } = topic;
  if (action === "close") {
    if (id === "carrito") {
      return {
        ok: false,
        reason: "unpushed",
        message:
          "No se tocó su worktree: tiene commits que no están en GitHub, o no se pudo comprobar.",
      };
    }

    closed.add(id);

    return {
      ok: true,
      reason: null,
      message: "Cerrado. Se borró su worktree.",
    };
  }

  starting.add(key);
  setTimeout(() => {
    starting.delete(key);
    if (topic.state === "free") {
      topic.state = "with-issue";
      topic.issue = {
        number: 90,
        url: `https://github.com/${topic.repo}/issues/90`,
        labels: [],
      };
    }

    sessions.push(session(id, { cwd: `/demo/${topic.repo}` }));
    tell();
  }, APPEARS_MS);

  return {
    ok: true,
    reason: null,
    message: "Se abrió su terminal. La sesión aparece en unos segundos.",
  };
}

/**
 * Reads the JSON of a request.
 * @param request - It.
 * @returns What it carries.
 */
async function bodyOf(request) {
  let text = "";
  for await (const chunk of request) text += chunk;

  return JSON.parse(text || "{}");
}

/**
 * What the panel would answer to an address of a topic.
 * @param key - The key of the topic.
 * @param what - The last part of the address.
 * @param method - The method.
 * @returns The code and the data.
 */
async function answerTopic(key, what, method) {
  await new Promise((resolve) => {
    setTimeout(resolve, ACTION_MS / (method === "POST" ? 1 : 3));
  });

  if (what === "decisions") {
    const data = decisionsOf(key.split(":").at(-1));

    return [data.error === undefined ? 200 : 502, data];
  }

  if (method === "GET") {
    return key.endsWith("carrito")
      ? [500, { error: "Git no contestó." }]
      : [200, { ignored: [".env", "node_modules/", "coverage/"], more: 4 }];
  }

  const answer = act(what, key);
  tell();

  return [answer.ok ? 200 : 409, answer];
}

/**
 * What the panel would answer.
 * @param request - What is asked.
 * @param path - Its address.
 * @returns The code and the data.
 */
async function answer(request, path) {
  const [, encoded, what] = /^\/api\/topics\/([^/]+)\/(\w+)$/u.exec(path) ?? [];
  if (encoded !== undefined) {
    return answerTopic(decodeURIComponent(encoded), what, request.method);
  }

  switch (path) {
    case "/api/health":
      return [200, { ok: true, name: "topics-board", version: "dev" }];
    case "/api/board":
    case "/api/refresh":
      return [200, stateNow()];
    case "/api/config":
      Object.assign(settings, await bodyOf(request));
      tell();

      return [200, { ok: true, reason: null, message: "Guardado." }];
    default:
      return [404, { error: "Eso no existe en el panel." }];
  }
}

const server = createServer(async (request, response) => {
  const [path] = request.url.split("?", 1);
  const names = repos.map(({ repo }) => repo);
  const file = files.get(
    repoAt(path, names) === null && path !== "/nope" ? path : "/",
  );
  if (file !== undefined) {
    response.writeHead(200, { ...SAFE_HEADERS, "Content-Type": file.type });
    response.end(file.body);

    return;
  }

  if (path === "/api/events") {
    response.writeHead(200, {
      ...SAFE_HEADERS,
      "Content-Type": "text/event-stream; charset=utf-8",
    });

    clients.add(response);
    response.on("close", () => clients.delete(response));
    response.write(`event: board\ndata: ${JSON.stringify(stateNow())}\n\n`);

    return;
  }

  const [status, data] = await answer(request, path);
  response.writeHead(status, {
    ...SAFE_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
  });

  response.end(JSON.stringify(data));
});

setInterval(() => {
  for (const client of clients) client.write("event: beat\ndata: {}\n\n");
}, BEAT_MS);

server.listen(port, "127.0.0.1", () => {
  console.warn(`http://127.0.0.1:${server.address().port}`);
});
