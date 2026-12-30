// Tests of the server with real requests: who gets in, limits, headers and what it reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { input, pr, topic } from "./fake-mac.mjs";
import { boards, KEY, open, panel, STATUS, TOPIC, until } from "./panel.mjs";

const ANA = "Tailscale-User-Login: ana@example.com";
const TIMES = { waitMs: 100, reuseMs: 0 };

const assertSafe = ({ headers }) => {
  const policy = headers["content-security-policy"];
  assert.equal(
    policy,
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  assert.equal(headers["x-frame-options"], "DENY");
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.equal(headers["cross-origin-resource-policy"], "same-origin");
};

test("who gets in, over the wire", async (context) => {
  const p = await panel(context);
  const tailnet = `Host: mac-ana.tail1.ts.net:${p.port}`;
  const forwarded = "X-Forwarded-For: 100.64.0.2";
  for (const [status, headers] of [
    [200, [p.local]],
    [200, [`Host: localhost:${p.port}`]],
    [200, [tailnet, ANA, forwarded]],
    [200, [`Host: mac-ana:${p.port}`, ANA, forwarded]],
    [403, []],
    [403, [p.local, p.local]],
    [403, [p.local, tailnet, ANA]],
    [403, [`Host: evil.example:${p.port}`]],
    [403, [p.local, forwarded]],
    [403, [p.local, ANA]],
    [403, [tailnet]],
    [403, [tailnet, ANA, ANA]],
    [403, [tailnet, ANA, "tailscale-user-login: leo@example.com"]],
    [403, [tailnet, "Tailscale-User-Login: leo@example.com"]],
    [403, [p.local, "Origin: https://evil.example"]],
    [403, [p.local, p.own, "Origin: https://evil.example"]],
    [403, [p.local, "Sec-Fetch-Site: cross-site"]],
  ]) {
    for (const path of ["/", "/api/health", "/api/board", "/nope"]) {
      const answer = await p.raw(`GET ${path}`, headers);
      const expected = path === "/nope" && status === 200 ? 404 : status;
      assert.equal(answer.status, expected, `${path} ${headers}`);
      assertSafe(answer);
      if (status === 403)
        assert.deepEqual(Object.keys(JSON.parse(answer.body)), ["error"]);
    }
  }
});

test("Tailscale that starts after the panel lets the owner in at once", async (context) => {
  const p = await panel(context, { status: { BackendState: "Stopped" } });
  const headers = [`Host: mac-ana:${p.port}`, ANA];
  assert.equal((await p.raw("GET /api/health", headers)).status, 403);

  p.setTailscale(STATUS);
  const now = Date.now;
  context.after(() => (Date.now = now));
  Date.now = () => now() + 10_000;
  assert.equal((await p.raw("GET /api/health", headers)).status, 200);
});

test("a POST needs its own Origin and to be JSON", async (context) => {
  const p = await panel(context);
  const size = "Content-Length: 2";
  for (const path of [
    "/api/refresh",
    "/api/config",
    `${TOPIC}/start`,
    `${TOPIC}/close`,
  ]) {
    for (const headers of [
      [p.local, p.json, size],
      [p.local, p.own, size],
      [p.local, "Origin: https://evil.example", p.json, size],
      [p.local, p.own, "Content-Type: text/plain", size],
    ]) {
      const answer = await p.raw(`POST ${path}`, headers, "{}");
      assert.equal(answer.status, 403, `${path} ${headers}`);
    }
  }
  assert.deepEqual([p.known.reads, p.log], [0, []]);
});

for (const scheme of ["http", "https"]) {
  test(`from the phone it needs the Origin with ${scheme} if it is published so`, async (context) => {
    const p = await panel(context);
    const name = `mac-ana.tail1.ts.net:${p.port}`;
    p.setServe({
      TCP: { [p.port]: { [scheme.toUpperCase()]: true } },
      Web: {
        [name]: {
          Handlers: { "/": { Proxy: `http://127.0.0.1:${p.port}` } },
        },
      },
    });
    const ask = async (from) =>
      p.raw(
        "POST /api/refresh",
        [`Host: ${name}`, ANA, `Origin: ${from}://${name}`, p.json].concat(
          "Content-Length: 2",
        ),
        "{}",
      );
    const other = scheme === "http" ? "https" : "http";
    assert.equal((await ask(scheme)).status, 200);
    assert.equal((await ask(other)).status, 403);
  });
}

test("once it is published with https, an Origin with http no longer gets in", async (context) => {
  const p = await panel(context);
  const name = `mac-ana.tail1.ts.net:${p.port}`;
  const serve = (scheme) =>
    p.setServe({
      TCP: { [p.port]: { [scheme]: true } },
      Web: {
        [name]: {
          Handlers: { "/": { Proxy: `http://127.0.0.1:${p.port}` } },
        },
      },
    });
  const ask = async () =>
    p.raw(
      "POST /api/refresh",
      [`Host: ${name}`, ANA, `Origin: http://${name}`, p.json].concat(
        "Content-Length: 2",
      ),
      "{}",
    );
  serve("HTTP");
  assert.equal((await ask()).status, 200);

  serve("HTTPS");
  const now = Date.now;
  context.after(() => (Date.now = now));
  Date.now = () => now() + 11_000;
  assert.equal((await ask()).status, 403);
});

test("a panel on any free port keeps no starts in a file", async (context) => {
  const p = await panel(context, {
    tools: { open: async () => "cmux" },
  });
  await p.get("/api/board");
  await p.post(`${TOPIC}/start`);

  const file = join(p.env.XDG_CACHE_HOME, "topics-board", "starts", "0.json");
  assert.equal(existsSync(file), false);
});

test("a body over 1 KB is refused, said or not", async (context) => {
  const p = await panel(context);
  const headers = [p.local, p.own, p.json];
  const long = JSON.stringify({ x: "a".repeat(1017) });
  assert.equal(long.length, 1025);

  const said = await p.raw(
    "POST /api/refresh",
    [...headers, "Content-Length: 1025"],
    long,
  );
  assert.equal(said.status, 413);
  assertSafe(said);

  const chunked = await p.raw(
    "POST /api/refresh",
    [...headers, "Transfer-Encoding: chunked"],
    `401\r\n${long}\r\n0\r\n\r\n`,
  );
  assert.equal(chunked.status, 413);

  const fits = await p.raw(
    "POST /api/refresh",
    [...headers, "Content-Length: 1024"],
    JSON.stringify({ x: "a".repeat(1016) }),
  );
  assert.equal(fits.status, 200);
});

test("a body that does not arrive is not waited for", async (context) => {
  const p = await panel(context);
  const headers = [p.local, p.own, p.json, "Content-Length: 9"];
  const answer = await p.raw("POST /api/refresh", headers, "{");

  assert.equal(answer.status, 408);
  assert.equal(p.known.reads, 0);
});

test("only known methods and addresses, and never a path of the disk", async (context) => {
  const p = await panel(context);
  const headers = [p.local, p.own, p.json];
  for (const [start, status, allow] of [
    ["PUT /api/config", 405, "GET, HEAD, POST"],
    ["DELETE /", 405, "GET, HEAD, POST"],
    ["OPTIONS /api/board", 405, "GET, HEAD, POST"],
    ["GET /api/config", 405, "POST"],
    [`GET ${TOPIC}/start`, 405, "POST"],
    ["POST /api/board", 405, "GET, HEAD"],
    [`POST ${TOPIC}/decisions`, 405, "GET, HEAD"],
    ["GET /../package.json", 404],
    ["GET /%2e%2e/package.json", 404],
    ["GET /index.html", 404],
    ["GET //evil.example/", 404],
    ["GET http://evil.example/", 404],
    ["GET /api", 404],
    ["GET /api/widgets", 404],
    ["GET /favicon.ico", 404],
    ["GET /acme/widgets/more", 404],
    ["POST /widgets", 405, "GET, HEAD"],
    ["GET /api/topics/%E0%A4%A/decisions", 404],
    ["GET /api/topics/acme/widgets:list/decisions", 404],
    ["GET /api/topics/nope/decisions", 404],
    [`POST /api/topics/${encodeURIComponent("Acme/widgets:list")}/start`, 404],
  ]) {
    const answer = await p.raw(start, headers);
    assert.equal(answer.status, status, start);
    assert.equal(answer.headers.allow, allow, start);
    assertSafe(answer);
    assert.equal(typeof JSON.parse(answer.body).error, "string");
  }
});

test("each repo has its page, whose icon keeps its name and its address", async (context) => {
  const p = await panel(context);

  for (const path of ["/widgets", "/Widgets/", "/acme/widgets"]) {
    const page = await p.raw(`GET ${path}`, [p.local]);
    assert.equal(page.status, 200, path);
    assertSafe(page);
    assert.match(
      page.body,
      /href="\/manifest\.webmanifest\?repo=acme%2Fwidgets"/u,
    );
    assert.match(page.body, /web-app-title" content="widgets"/u);
  }

  const own = await p.raw("GET /manifest.webmanifest?repo=acme%2Fwidgets", [
    p.local,
  ]);
  const { name, start_url: start, icons } = JSON.parse(own.body);
  assert.deepEqual([name, start, icons.length], ["widgets", "/widgets", 3]);
  for (const query of ["", "?repo=acme%2Fnope", "?repo=%3Cb%3E"]) {
    const { body } = await p.raw(`GET /manifest.webmanifest${query}`, [
      p.local,
    ]);
    assert.equal(JSON.parse(body).start_url, "/", query);
  }
});

test("a repo that is not in the panel is not found, and the page comes to say it", async (context) => {
  const p = await panel(context);
  for (const path of ["/nope", "/acme/nope", "/constructor", "/__proto__"]) {
    const page = await p.raw(`GET ${path}`, [p.local]);
    assert.equal(page.status, 404, path);
    assert.match(page.body, /^<!doctype html>/u);
    assert.doesNotMatch(page.body, /nope/u);
    assertSafe(page);
  }
});

test("serves the page and its files, and HEAD without a body", async (context) => {
  const p = await panel(context);

  const page = await p.raw("GET /?x=1", [p.local]);
  assert.equal(page.headers["content-type"], "text/html; charset=utf-8");
  assert.match(page.body, /^<!doctype html>/);
  assert.doesNotMatch(page.body, /<style|<script>| style=| on\w+=/);
  assertSafe(page);
  const styles = await p.raw("GET /style.css", [p.local]);
  assert.equal(styles.headers["content-type"], "text/css; charset=utf-8");

  const head = await p.raw("HEAD /", [p.local]);
  assert.deepEqual([head.status, head.body], [200, ""]);
  assert.equal(head.headers["content-length"], page.headers["content-length"]);
  const events = await p.raw("HEAD /api/events", [p.local]);
  assert.deepEqual([events.status, events.body, p.known.reads], [200, "", 0]);
});

test("health says the version, and nobody keeps the API", async (context) => {
  const p = await panel(context);
  const answer = await p.get("/api/health");

  assert.deepEqual(answer.json, {
    ok: true,
    name: "topics-board",
    version: "9.9.9",
  });
  assert.equal(answer.headers["cache-control"], "no-store");
});

test("ten requests of the board make one read, one after another or at once", async (context) => {
  const p = await panel(context);
  for (let index = 0; index < 10; index += 1) await p.get("/api/board");
  assert.equal(p.known.reads, 1);

  const other = await panel(context, {
    readerTimes: TIMES,
    sources: (known) => ({
      repo: async () => {
        known.reads += 1;
        await sleep(50);
        return input(known.topics).repos[0];
      },
    }),
  });
  await Promise.all(Array.from({ length: 10 }, () => other.get("/api/board")));
  assert.equal(other.known.reads, 1);
});

test("the board has the settings and when each repo was read, without folders", async (context) => {
  const p = await panel(context);
  const { json, body } = await p.get("/api/board");

  assert.deepEqual(
    json.cards.map(({ key }) => key),
    [KEY],
  );
  assert.equal(json.refreshing, false);
  assert.equal(json.settingsProblem, null);
  assert.equal(json.version, "9.9.9");
  assert.deepEqual(json.settings, {
    slots: 10,
    port: 4790,
    terminal: "auto",
    tailscale: false,
    startAtLogin: false,
  });
  const [{ readAt, ...repo }] = json.repos;
  assert.deepEqual(repo, {
    repo: "acme/widgets",
    permissions: "free",
    stale: false,
  });
  assert.ok(Date.parse(readAt) <= Date.now());
  assert.ok(!body.includes(p.tmp));
});

test("a slow repo does not hold the board, not even the first one", async (context) => {
  let isFirst = true;
  let release;
  const p = await panel(context, {
    readerTimes: TIMES,
    sources: () => ({
      repo: async (repo) => {
        if (repo === "acme/api") {
          await new Promise((resolve) => (release = resolve));
          return { repo, problem: "sin red" };
        }
        return input([topic(isFirst ? "list" : "cart")]).repos[0];
      },
    }),
  });
  p.setConfig({
    repos: {
      "acme/widgets": { path: p.main },
      "acme/api": { path: p.main },
    },
  });

  const first = await p.get("/api/board");
  assert.deepEqual(
    first.json.cards.map(({ id }) => id),
    ["list"],
  );
  assert.equal(first.json.refreshing, true);
  assert.equal(first.json.repos[1].readAt, null);

  release();
  isFirst = false;
  await until(async () => {
    const { json } = await p.get("/api/board");
    return json.cards[0].id === "cart" && json.refreshing;
  });
  release();
});

test("a repo that fails keeps its last reading, with the problem and its time", async (context) => {
  let isDown = false;
  const p = await panel(context, {
    readerTimes: TIMES,
    sources: (known) => ({
      repo: async (repo) =>
        isDown
          ? { repo, problem: `No se pudo leer ${repo} en /srv/x.` }
          : input(known.topics).repos[0],
    }),
  });
  const good = await p.get("/api/board");
  isDown = true;
  const { json } = await p.get("/api/board");

  assert.deepEqual(
    json.cards.map(({ id }) => id),
    ["list"],
  );
  assert.deepEqual(json.problems, [
    {
      repo: "acme/widgets",
      tellIn: ["acme/widgets"],
      unread: true,
      text: "No se pudo leer acme/widgets en (ruta).",
    },
  ]);
  assert.equal(json.repos[0].stale, true);
  assert.equal(json.repos[0].readAt, good.json.repos[0].readAt);

  const start = await p.post(`${TOPIC}/start`);
  assert.equal(start.status, 500);
  assert.equal(start.json.reason, "error");
  assert.match(start.json.message, /No se pudo leer acme\/widgets/);
});

test("settings that cannot be read are told, with the last board if there is one", async (context) => {
  const p = await panel(context, { readerTimes: TIMES });
  p.setConfig([]);
  const none = await p.get("/api/board");
  assert.equal(none.status, 500);
  assert.equal(none.json.error, "board.json no tiene un objeto JSON.");

  p.setConfig({ repos: { "acme/widgets": { path: p.main } } });
  await p.get("/api/board");
  p.setConfig({ slots: 99 });
  const { json } = await p.get("/api/board");
  assert.match(json.settingsProblem, /^En board\.json, «slots»/);
  assert.equal(json.cards.length, 1);
});

test("what fails inside is not told outside", async (context) => {
  const p = await panel(context, {
    sources: () => ({
      sessions: () => {
        throw new TypeError(`secret in ${p.tmp}`);
      },
    }),
  });
  const { status, json } = await p.get("/api/board");

  assert.equal(status, 500);
  assert.deepEqual(json, {
    error: "Algo falló en el panel. Vuelve a intentar.",
  });
  assert.deepEqual(p.log, ["error: TypeError"]);
});

test("events come when something changes, and only while someone looks it reads", async (context) => {
  const p = await panel(context, {
    eventTimes: { fullMs: 60, localMs: 20, beatMs: 30 },
    readerTimes: { waitMs: 3000, reuseMs: 0 },
  });
  await sleep(150);
  assert.equal(p.known.reads, 0);

  const page = p.watch();
  await until(() => p.known.reads >= 4);
  assert.match(page.text, /content-type: text\/event-stream/i);
  assert.match(page.text, /^event: beat\ndata: \{\}\n\n/mu);
  assert.equal(boards(page.text).length, 1);

  const reads = p.known.reads;
  p.known.sessions = [
    {
      pid: 1,
      cwd: p.main,
      name: "list",
      remoteId: null,
      status: "waiting",
      waiting: true,
      startedAt: 1,
    },
  ];
  await until(() => boards(page.text).length === 2);
  assert.equal(boards(page.text)[1].cards[0].reason, "session-waiting");
  assert.ok(p.known.reads <= reads + 1);

  page.socket.destroy();
  await sleep(100);
  const before = p.known.reads;
  await sleep(200);
  assert.equal(p.known.reads, before);
});

test("one that listens quietly makes it read less, and a page as usual", async (context) => {
  const p = await panel(context, {
    eventTimes: { fullMs: 20, localMs: 20, beatMs: 20, quietFullMs: 60_000 },
  });
  const app = p.watch("?quiet=1");
  await until(() => app.text.includes("event: board"));
  await sleep(150);
  assert.equal(p.known.reads, 1);
  p.watch("?quiet=0");
  await until(() => p.known.reads >= 4);
});

test("a page that looks sees a session that waits without asking GitHub", async (context) => {
  const p = await panel(context, {
    eventTimes: { fullMs: 60_000, localMs: 20, beatMs: 60_000 },
  });
  const page = p.watch();
  await until(() => boards(page.text).length === 1);
  p.known.sessions = [
    {
      pid: 1,
      cwd: p.main,
      name: "list",
      remoteId: null,
      status: "waiting",
      waiting: true,
      startedAt: 1,
    },
  ];
  await until(() => boards(page.text).length === 2);

  assert.equal(p.known.reads, 1);
  page.socket.destroy();
});

test("at most twenty pages look at once", async (context) => {
  const p = await panel(context);
  const pages = Array.from({ length: 20 }, () => p.watch());
  await until(() => pages.every(({ text }) => text.includes("retry:")));

  const refused = await p.raw("GET /api/events", [p.local]);
  assert.equal(refused.status, 503);
  assertSafe(refused);

  pages[0].socket.destroy();
  let again;
  await until(async () => {
    again = p.watch();
    await until(() => again.text !== "");
    return again.text.startsWith("HTTP/1.1 200");
  });
  for (const { socket } of [...pages, again]) socket.destroy();
});

test("what is not HTTP gets an error, and stopping ends the pages that look", async (context) => {
  const p = await panel(context);
  const bad = open(p.port, "GET / HTTP/1.1\r\nno header\r\n\r\n");
  await bad.end;
  assert.match(bad.text, /^HTTP\/1\.1 400 /);
  assert.match(bad.text, /X-Frame-Options: DENY/);

  const page = p.watch();
  await until(() => page.text.includes("retry:"));
  await p.stop();
  await page.end;
  await assert.rejects(
    p.raw("GET /api/health", [p.local]).then(({ status }) => assert.ok(status)),
  );
});

test("a PR that changes is told, but not the time that goes by", async (context) => {
  const p = await panel(context, {
    topics: [
      topic("list", "in-progress", {
        prs: [pr({ updatedAt: "2020-01-10T10:00:00Z" })],
      }),
    ],
    eventTimes: { fullMs: 30, localMs: 1000, beatMs: 60_000 },
    readerTimes: { waitMs: 3000, reuseMs: 0 },
  });
  const page = p.watch();
  await until(() => p.known.reads >= 4);
  assert.equal(boards(page.text).length, 1);

  p.known.topics = [
    topic("list", "in-progress", {
      prs: [pr({ updatedAt: "2020-01-10T11:00:00Z" })],
    }),
  ];
  await until(() => boards(page.text).length === 2);
  page.socket.destroy();
});

test("a page that leaves while Tailscale is asked does not count as looking", async (context) => {
  const p = await panel(context, {
    tailscaleSeconds: 0.5,
    eventTimes: { fullMs: 20, localMs: 20, beatMs: 20 },
    readerTimes: { waitMs: 3000, reuseMs: 0 },
  });
  const pages = Array.from({ length: 20 }, () =>
    open(
      p.port,
      `GET /api/events HTTP/1.1\r\nHost: mac-ana:${p.port}\r\n${ANA}\r\n\r\n`,
    ),
  );
  await sleep(150);
  for (const { socket, text } of pages) {
    assert.equal(text, "");
    socket.destroy();
  }

  const answer = await p.raw("GET /api/health", [
    `Host: mac-ana:${p.port}`,
    ANA,
  ]);
  assert.equal(answer.status, 200);
  await sleep(200);
  assert.equal(p.known.reads, 0);

  const page = p.watch();
  await until(() => page.text !== "");
  assert.match(page.text, /^HTTP\/1\.1 200/);
  page.socket.destroy();
});

test("settings written during a read are not undone by it", async (context) => {
  let hold = null;
  const p = await panel(context, {
    readerTimes: { waitMs: 3000, reuseMs: 0 },
    sources: () => ({
      checkouts: async () => {
        await hold?.wait;
        return { "acme/widgets": { path: "/w", worktrees: [] } };
      },
    }),
  });
  await p.get("/api/board");
  let release;
  hold = { wait: new Promise((resolve) => (release = resolve)) };
  const reads = p.known.reads;
  const reading = p.get("/api/board");
  await until(() => p.known.reads > reads);

  assert.equal((await p.post("/api/config", '{"slots":4}')).status, 200);
  release();
  assert.equal((await reading).json.settings.slots, 4);
});
