// Tests of what the buttons do, through the server: nothing real is opened or closed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { programsOf } from "../dist/programs.js";
import { TerminalError } from "../dist/terminal.js";
import { readCheckout } from "../dist/worktrees.js";
import { pr, topic } from "./fake-mac.mjs";
import { boards, KEY, panel, STATUS, TOPIC, until } from "./panel.mjs";

const topicOf = (id) =>
  `/api/topics/${encodeURIComponent(`acme/widgets:${id}`)}`;

test("two presses at once start one session, and the board says it is starting", async (context) => {
  const jobs = [];
  const p = await panel(context, {
    tools: { open: async (job) => (jobs.push(job), "cmux") },
  });
  const page = p.watch();
  await until(() => boards(page.text).length === 1);

  const both = await Promise.all([
    p.post(`${TOPIC}/start`),
    p.post(`${TOPIC}/start`),
  ]);

  for (const { status, json } of both) {
    assert.equal(status, 200);
    assert.deepEqual([json.ok, json.reason], [true, null]);
  }
  assert.equal(jobs.length, 1);
  await until(() => boards(page.text).at(-1).cards[0].starting);
  page.socket.destroy();

  const third = await p.post(`${TOPIC}/start`);
  assert.deepEqual([third.status, third.json.reason], [409, "starting"]);
  assert.equal(third.json.message, "Ya se está abriendo.");
  assert.deepEqual(p.log, ["start list: ok", "start list: starting"]);
});

test("an action reads again: what the page saw may be old", async (context) => {
  const jobs = [];
  const p = await panel(context, {
    tools: { open: async (job) => (jobs.push(job), "cmux") },
  });
  await p.get("/api/board");
  p.known.topics = [topic("list", "in-progress", { prs: [pr()] })];

  const { status, json } = await p.post(`${TOPIC}/start`);

  assert.deepEqual([status, json.ok, json.reason], [409, false, "not-free"]);
  assert.deepEqual(jobs, []);
  await until(
    async () =>
      (await p.get("/api/board")).json.cards[0].state === "in-progress",
  );
});

test("a terminal that may be open is told as unknown and is not opened twice", async (context) => {
  let opened = 0;
  const p = await panel(context, {
    tools: {
      open: async () => {
        opened += 1;
        throw new TerminalError("cmux no dijo.", true);
      },
    },
  });
  const first = await p.post(`${TOPIC}/start`);
  assert.deepEqual(
    [first.status, first.json.ok, first.json.reason],
    [409, false, "unknown"],
  );
  assert.match(first.json.message, /cmux/);

  const second = await p.post(`${TOPIC}/start`);
  assert.equal(second.json.reason, "starting");
  assert.equal(opened, 1);
  assert.equal((await p.get("/api/board")).json.cards[0].starting, true);
});

test("a terminal that did not open is an error for the user, and can be tried again", async (context) => {
  let error = new TerminalError("No hay terminal.");
  const p = await panel(context, {
    tools: {
      open: async () => {
        throw error;
      },
    },
  });
  const known = await p.post(`${TOPIC}/start`);
  assert.deepEqual(
    [known.status, known.json],
    [500, { ok: false, reason: "error", message: "No hay terminal." }],
  );

  error = Object.assign(new Error(`EACCES ${p.tmp}`), { code: "EACCES" });
  const other = await p.post(`${TOPIC}/start`);
  assert.equal(
    other.json.message,
    "Algo falló en el panel. Vuelve a intentar.",
  );
});

test("closes go one at a time, each one once, and nothing else is done to a topic meanwhile", async (context) => {
  const events = [];
  const ends = [];
  const p = await panel(context, {
    topics: ["a", "b"].map((id) => topic(id, "done")),
    tools: {
      close: async ({ id }) => {
        events.push(id);
        return new Promise((resolve) => ends.push(resolve));
      },
    },
  });
  const [a, again, b] = [
    p.post(`${topicOf("a")}/close`),
    p.post(`${topicOf("a")}/close`),
    p.post(`${topicOf("b")}/close`),
  ];
  await until(() => ends.length === 1);
  const resume = await p.post(`${topicOf(events[0])}/resume`);
  assert.deepEqual([resume.status, resume.json.reason], [409, "other-action"]);
  assert.equal(events.length, 1);

  ends[0]("dirty");
  await until(() => ends.length === 2);
  ends[1](null);
  const answers = await Promise.all([a, again, b]);

  assert.equal(events.length, 2);
  const dirty = answers.filter(({ json }) => json.reason === "dirty");
  assert.ok(
    dirty.every(
      ({ status, json }) => status === 409 && /^No se tocó/.test(json.message),
    ),
  );
  assert.equal(dirty.length, events[0] === "a" ? 2 : 1);
  const done = answers.find(({ json }) => json.ok);
  assert.equal(done.json.onlyTerminal, true);
});

test("closing says that a worktree was deleted if there was one", async (context) => {
  const p = await panel(context, {
    topics: [
      topic("list", "done", {
        prs: [pr({ state: "MERGED", mergedAt: "2027-01-10T10:00:00Z" })],
      }),
    ],
    tools: {
      close: async (_card, tools) => {
        await tools.read();
        return null;
      },
    },
    sources: () => ({
      checkouts: async () => ({
        "acme/widgets": {
          path: "/work/widgets",
          worktrees: [{ path: "/work/list", branch: "feat/list", lock: null }],
        },
      }),
    }),
  });
  const { status, json } = await p.post(`${TOPIC}/close`);

  assert.equal(status, 200);
  assert.deepEqual(json, {
    ok: true,
    reason: null,
    message: "Cerrado. Se borró su worktree.",
  });
});

test("what closing would delete can be seen before", async (context) => {
  const p = await panel(context, {
    tools: {
      closePreview: async (card, tools) => {
        const { repos } = await tools.read();
        return { ignored: [card.id, repos[0].repo], more: 3 };
      },
    },
  });
  const { status, json } = await p.get(`${TOPIC}/close`);
  assert.equal(status, 200);
  assert.deepEqual(json, { ignored: ["list", "acme/widgets"], more: 3 });
  assert.equal((await p.get(`${topicOf("nope")}/close`)).status, 404);
});

test("the real preview is used, and what git cannot tell is an error", async (context) => {
  const p = await panel(context, {
    topics: [
      topic("list", "done", {
        prs: [pr({ state: "MERGED", mergedAt: "2027-01-10T10:00:00Z" })],
      }),
    ],
    sources: () => ({
      checkouts: async (repos) => ({
        "acme/widgets": await readCheckout(
          repos["acme/widgets"].path,
          programsOf(process.env),
        ),
      }),
    }),
  });
  const git = (cwd, ...args) =>
    execFileSync("git", args, { cwd, stdio: "ignore" });
  const wt = join(p.tmp, "list");
  const user = ["-c", "user.name=Ana", "-c", "user.email=ana@example.com"];
  git(p.main, "init", "-b", "main");
  writeFileSync(join(p.main, ".gitignore"), ".env\n");
  git(p.main, "add", ".");
  git(p.main, ...user, "commit", "-m", "first");
  git(p.main, "worktree", "add", "-b", "feat/list", wt);
  writeFileSync(join(wt, ".env"), "KEY=1");

  const seen = await p.get(`${TOPIC}/close`);
  assert.deepEqual(
    [seen.status, seen.json],
    [200, { ignored: [".env"], more: 0 }],
  );

  const failing = await panel(context, {
    tools: {
      closePreview: async () => {
        throw new Error("No se pudo ver.");
      },
    },
  });
  const failed = await failing.get(`${TOPIC}/close`);
  assert.deepEqual(
    [failed.status, failed.json],
    [500, { error: "No se pudo ver." }],
  );
});

test("a topic being opened is told as such to who closes it", async (context) => {
  const seen = [];
  const p = await panel(context, {
    tools: {
      open: async () => {
        throw new TerminalError("No se sabe.", true);
      },
      close: async (_card, tools) => {
        seen.push(...(await tools.read()).starting);
        return "kept";
      },
    },
  });
  await p.post(`${TOPIC}/start`);
  await p.post(`${TOPIC}/close`);

  assert.deepEqual(seen, [KEY]);
});

test("stopping waits for the action that goes on", async (context) => {
  let end;
  const p = await panel(context, {
    topics: [topic("list", "done")],
    tools: { close: async () => new Promise((resolve) => (end = resolve)) },
  });
  const closing = p.post(`${TOPIC}/close`);
  await until(() => end !== undefined);
  let isStopped = false;
  const stopping = p.stop().then(() => (isStopped = true));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(isStopped, false);

  end(null);
  await stopping;
  assert.equal((await closing).json.ok, true);
});

test("the page changes a few settings and the rest stays as written", async (context) => {
  const p = await panel(context);
  const body = {
    slots: 4,
    terminal: "cmux",
    permissions: { "Acme/Widgets": "auto" },
  };
  const { status, json } = await p.post("/api/config", JSON.stringify(body));

  assert.equal(status, 200);
  assert.deepEqual(json, { ok: true, reason: null, message: "Guardado." });
  assert.deepEqual(p.readFile(), {
    other: 1,
    slots: 4,
    terminal: "cmux",
    repos: { "acme/widgets": { path: p.main, permissions: "auto", note: "x" } },
  });
  const board = (await p.get("/api/board")).json;
  assert.deepEqual(
    [board.settings.slots, board.repos[0].permissions],
    [4, "auto"],
  );
  assert.deepEqual(p.log, ["config slots,terminal,permissions: ok"]);
});

test("any other setting is refused and nothing is written", async (context) => {
  const p = await panel(context);
  const before = p.readFile();
  for (const [status, body] of [
    [400, "{"],
    [400, "[]"],
    [400, "{}"],
    [400, '{"port":5000}'],
    [400, '{"slots":4,"tailscale":true}'],
    [400, '{"startAtLogin":true}'],
    [400, '{"repos":{"acme/widgets":{"path":"/"}}}'],
    [400, '{"__proto__":{"slots":4}}'],
    [400, '{"slots":0}'],
    [400, '{"slots":21}'],
    [400, '{"slots":"4"}'],
    [400, '{"terminal":"rm"}'],
    [400, '{"permissions":{"acme/widgets":"root"}}'],
    [400, '{"permissions":["free"]}'],
    [404, '{"permissions":{"acme/other":"auto"}}'],
    [404, '{"permissions":{"__proto__":"auto"}}'],
  ]) {
    const answer = await p.post("/api/config", body);
    assert.equal(answer.status, status, body);
    assert.equal(typeof answer.json.error, "string");
  }
  assert.deepEqual(p.readFile(), before);
});

test("a repo is set free only from the Mac", async (context) => {
  const p = await panel(context);
  const phone = [
    `Host: mac-ana:${p.port}`,
    `Origin: http://mac-ana:${p.port}`,
    `Tailscale-User-Login: ${STATUS.User[7].LoginName}`,
    "X-Forwarded-For: 100.64.0.2",
  ];
  const set = (value, headers) =>
    p.post(
      "/api/config",
      JSON.stringify({ permissions: { "acme/widgets": value } }),
      headers,
    );

  assert.equal((await set("auto", phone)).status, 200);
  const refused = await set("free", phone);
  assert.equal(refused.status, 403);
  assert.match(refused.json.error, /desde el Mac/);
  assert.equal(p.readFile().repos["acme/widgets"].permissions, "auto");
  assert.equal((await set("free")).status, 200);
  assert.equal(p.readFile().repos["acme/widgets"].permissions, "free");
});

const decision = (title) => ({
  title,
  risk: null,
  decidedBy: "Ana",
  source: "PR 8",
  discarded: "<b>otra</b>",
  text: "",
});

function decisions(context, options) {
  const data = {
    dataVersion: 3,
    topic: "list",
    source: "branch",
    decisions: [decision("Una")],
  };
  return panel(context, options).then((p) => {
    const say = (answer) =>
      writeFileSync(
        join(p.main, "answer.sh"),
        `echo x >> "${p.tmp}/asked"; ${answer}\n`,
      );
    p.repo("widgets", JSON.stringify(data), {
      tools: { "@ramon-sg/issue-flow": "0.11.0" },
    });
    say("cat answer.json");
    return {
      ...p,
      say,
      data,
      set: (more) =>
        writeFileSync(
          join(p.main, "answer.json"),
          JSON.stringify({ ...data, ...more }),
        ),
    };
  });
}

test("decisions are read in the main checkout and kept while the PR does not change", async (context) => {
  const p = await decisions(context, {
    readerTimes: { waitMs: 3000, reuseMs: 0 },
    topics: [topic("list", "in-progress", { prs: [pr()] })],
  });
  const first = await p.get(`${TOPIC}/decisions`);
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, {
    source: "branch",
    decisions: [decision("Una")],
  });

  p.set({ decisions: [decision("Dos")] });
  assert.equal(
    (await p.get(`${TOPIC}/decisions`)).json.decisions[0].title,
    "Una",
  );

  p.known.topics = [
    topic("list", "in-progress", {
      prs: [pr({ updatedAt: "2027-01-10T11:00:00Z" })],
    }),
  ];
  await p.get("/api/board");
  assert.equal(
    (await p.get(`${TOPIC}/decisions`)).json.decisions[0].title,
    "Dos",
  );

  p.set({ decisions: [] });
  const now = Date.now;
  context.after(() => (Date.now = now));
  Date.now = () => now() + 60_000;
  assert.deepEqual((await p.get(`${TOPIC}/decisions`)).json.decisions, []);
});

test("decisions that cannot be read say why, and are tried again", async (context) => {
  const p = await decisions(context);
  const problem = async () => {
    const { status, json } = await p.get(`${TOPIC}/decisions`);
    assert.equal(status, 502);
    return json.error;
  };
  p.say("echo 'issue-flow: no hay red' >&2; exit 1");
  assert.match(await problem(), /issue-flow: no hay red/);
  p.say("cat answer.json");
  for (const wrong of [
    { topic: "other" },
    { dataVersion: 4 },
    { source: "x" },
    { decisions: [{ title: 1 }] },
    { decisions: null },
  ]) {
    p.set(wrong);
    assert.match(await problem(), /forma esperada/);
  }
  p.set({});
  assert.equal((await p.get(`${TOPIC}/decisions`)).status, 200);
});

test("an older issue-flow has no decisions, and it is said", async (context) => {
  const p = await panel(context);
  const { status, json } = await p.get(`${TOPIC}/decisions`);

  assert.equal(status, 502);
  assert.match(json.error, /0\.11\.0 o posterior.*acme\/widgets usa 0\.10\.0/);
  assert.equal(KEY, "acme/widgets:list");
});
