// Tests of `startTopic` and `resumeTopic`: what opens the terminal is false.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { buildBoard } from "../dist/board.js";
import { resumeTopic, startTopic } from "../dist/start.js";
import { keptStarts, Starting } from "../dist/starting.js";
import { TerminalError } from "../dist/terminal.js";
import { config, input, mac, pr, topic } from "./fake-mac.mjs";

const KEY = "acme/widgets:list";

function setup(context) {
  const s = mac(context);
  const main = s.repo("widgets", "{}");
  const api = s.repo("api", "{}");
  const guard = (path) => {
    mkdirSync(join(path, ".claude"), { recursive: true });
    writeFileSync(join(path, ".claude/repo-guard.config.json"), "{}");
  };
  guard(main);
  const repos = {
    "acme/widgets": { path: main, permissions: "auto" },
    "acme/api": { path: api, permissions: "auto" },
  };
  const read = (topics, more = {}) =>
    input(topics, {
      config: config({ repos }),
      worktrees: {
        "acme/widgets": { path: main, worktrees: [] },
        "acme/api": { path: api, worktrees: [] },
      },
      ...more,
    });
  const jobs = [];
  let clock = 0;
  const starting = new Starting(() => clock);
  const toolsFor = (fresh, more = {}) => ({
    programs: s.programs,
    starting,
    read: async () => fresh,
    open: async (job) => {
      jobs.push(job);
      return "cmux";
    },
    ...more,
  });
  const cardIn = (from, id = "list") =>
    buildBoard(from).cards.find((card) => card.id === id);
  return {
    ...s,
    main,
    api,
    guard,
    repos,
    read,
    jobs,
    starting,
    toolsFor,
    cardIn,
    wait: (ms) => (clock += ms),
    start: (from, fresh = from, id = "list", more = {}) =>
      startTopic(cardIn(from, id), buildBoard(from), toolsFor(fresh, more)),
    resume: (from, fresh = from, more = {}) =>
      resumeTopic(cardIn(from), toolsFor(fresh, more)),
  };
}

const no = (reason) => ({ ok: false, reason });
const session = (cwd, name = "list") => ({
  cwd,
  name,
  remoteId: null,
  waiting: false,
  startedAt: 1,
});

test("the agent gets the folder of Claude that the panel reads", async (context) => {
  const s = setup(context);
  const programs = {
    ...s.programs,
    env: { ...s.programs.env, CLAUDE_CONFIG_DIR: "/work/my claude" },
  };
  const from = s.read([topic("list")]);
  await s.start(from, from, "list", { programs });
  assert.deepEqual(s.jobs[0].argv.slice(0, 2), [
    "/usr/bin/env",
    "CLAUDE_CONFIG_DIR=/work/my claude",
  ]);

  // NOTE: one that is relative says a different folder in each place.
  programs.env.CLAUDE_CONFIG_DIR = "claude";
  s.starting.end(KEY);
  await s.start(from, from, "list", { programs });
  assert.notEqual(s.jobs[1].argv[0], "/usr/bin/env");
});

test("starts in the main checkout with the pinned issue-flow", async (context) => {
  const s = setup(context);

  assert.deepEqual(await s.start(s.read([topic("list")])), { ok: true });

  const [{ cwd, argv, name, group }] = s.jobs;
  assert.deepEqual([cwd, name, group], [s.main, "list", "Tienda"]);
  assert.deepEqual(argv.slice(-3), ["topics", "start", "list"]);
  assert.match(argv.at(-4), /issue-flow\/bundle\/cli\.js$/);
  assert.deepEqual([...s.starting.keys()], [KEY]);
});

test("two at once open one terminal", async (context) => {
  const s = setup(context);
  const read = s.read([topic("list")]);

  const both = await Promise.all([s.start(read), s.start(read)]);

  assert.deepEqual(both, [{ ok: true }, no("starting")]);
  assert.equal(s.jobs.length, 1);
  assert.deepEqual(await s.start(read), no("starting"));
});

test("two topics at once do not share the last slot", async (context) => {
  const s = setup(context);
  const read = s.read([topic("list"), topic("cart")], {
    config: config({ repos: s.repos, slots: 1 }),
  });

  const both = await Promise.all([s.start(read), s.start(read, read, "cart")]);

  assert.deepEqual(both, [{ ok: true }, no("full")]);
  assert.equal(s.jobs.length, 1);
});

test("without a free slot it is full, also if that is only seen now", async (context) => {
  const s = setup(context);
  const one = { config: config({ repos: s.repos, slots: 1 }) };
  const free = s.read([topic("list"), topic("cart")], one);
  const full = s.read(
    [topic("list"), topic("cart", "in-progress", { prs: [pr()] })],
    one,
  );

  assert.deepEqual(await s.start(full), no("full"));
  assert.deepEqual(await s.start(free, full), no("full"));
  assert.deepEqual(s.jobs, []);
  assert.deepEqual([...s.starting.keys()], []);
});

test("one that is no longer free does not start", async (context) => {
  const s = setup(context);
  const free = s.read([topic("list")]);
  const human = topic("list", "with-issue");
  human.issue.labels = ["needs-human"];

  for (const [name, fresh] of Object.entries({
    human: s.read([human]),
    blocked: s.read([topic("list", "blocked")]),
    unread: s.read([topic("list", "unread")]),
    done: s.read([topic("list", "done")]),
    going: s.read([topic("list", "in-progress", { prs: [pr()] })]),
    live: s.read([topic("list")], { sessions: [session(s.main)] }),
    gone: s.read([]),
  })) {
    assert.deepEqual(await s.start(free, fresh), no("not-free"), name);
  }
  assert.deepEqual(s.jobs, []);
});

test("one with an issue and no session starts", async (context) => {
  const s = setup(context);

  assert.deepEqual(await s.start(s.read([topic("list", "with-issue")])), {
    ok: true,
  });
});

test("the guard and the permissions are those of the repo of the work", async (context) => {
  const s = setup(context);
  const read = () => s.read([topic("list", "free", { repo: "acme/api" })]);

  assert.deepEqual(await s.start(read()), no("no-guard"));

  s.repos["acme/api"].permissions = "free";
  assert.deepEqual(await s.start(read()), { ok: true });
  assert.deepEqual(s.jobs[0].argv.slice(-4), [
    "topics",
    "start",
    "list",
    "--free",
  ]);
  assert.equal(s.jobs[0].cwd, s.main);

  s.starting.end(KEY);
  s.repos["acme/api"].permissions = "auto";
  s.guard(s.api);
  assert.deepEqual(await s.start(read()), { ok: true });
  assert.equal(s.jobs[1].argv.at(-1), "list");
});

test("an id that is not a slug throws and opens nothing", async (context) => {
  const s = setup(context);
  const read = s.read([topic("list", "in-progress", { prs: [pr()] })]);

  for (const id of ["a b", "a;b", "-list", "", "../x"]) {
    const card = { ...s.cardIn(read), id };
    const tools = s.toolsFor(read);
    await assert.rejects(startTopic(card, buildBoard(read), tools));
    await assert.rejects(resumeTopic(card, tools));
  }
  assert.deepEqual(s.jobs, []);
  assert.deepEqual([...s.starting.keys()], []);
});

test("it is starting until it shows a PR or a session, or ten minutes pass", async (context) => {
  const s = setup(context);
  const read = s.read([topic("list")]);
  const cards = (from) => buildBoard(from).cards;

  await s.start(read);
  s.starting.settle(cards(s.read([topic("list", "with-issue")])));
  s.wait(599_000);
  assert.equal(s.starting.keys().size, 1);
  s.wait(1000);
  assert.equal(s.starting.keys().size, 0);

  for (const shown of [
    s.read([topic("list", "in-progress", { prs: [pr()] })]),
    s.read([topic("list", "with-issue")], { sessions: [session(s.main)] }),
  ]) {
    assert.deepEqual(await s.start(read), { ok: true });
    s.starting.settle(cards(shown));
    assert.equal(s.starting.keys().size, 0);
  }
});

test("an old merged PR does not show that a start came up", async (context) => {
  const s = setup(context);
  const old = topic("list", "with-issue", { prs: [pr({ state: "MERGED" })] });
  const read = s.read([old]);

  assert.deepEqual(await s.start(read), { ok: true });
  s.starting.settle(buildBoard(read).cards);
  assert.deepEqual([...s.starting.keys()], [KEY]);
  assert.deepEqual(await s.start(read), no("starting"));
  assert.equal(s.jobs.length, 1);

  const opened = { ...old, prs: [...old.prs, pr({ number: 9 })] };
  s.starting.settle(buildBoard(s.read([opened])).cards);
  assert.equal(s.starting.keys().size, 0);
});

test("one with an open PR does not start, also if that is only seen now", async (context) => {
  const s = setup(context);
  const open = s.read([topic("list", "with-issue", { prs: [pr()] })]);

  assert.deepEqual(await s.start(open), no("not-free"));
  assert.deepEqual(
    await s.start(s.read([topic("list", "with-issue")]), open),
    no("not-free"),
  );
  assert.deepEqual(s.jobs, []);
});

test("only a session shows that a resumed one came up", async (context) => {
  const s = setup(context);
  const open = topic("list", "in-progress", { prs: [pr()] });
  const read = s.read([open]);

  assert.deepEqual(await s.resume(read), { ok: true });
  s.starting.settle(buildBoard(read).cards);
  assert.deepEqual(await s.resume(read), no("starting"));
  assert.equal(s.jobs.length, 1);

  const live = s.read([open], { sessions: [session(s.main)] });
  s.starting.settle(buildBoard(live).cards);
  assert.equal(s.starting.keys().size, 0);
});

test("a failure frees the topic, unless its terminal may be open", async (context) => {
  const s = setup(context);
  const read = s.read([topic("list")]);
  const failing = (error) => ({
    open: async () => {
      throw error;
    },
  });

  await assert.rejects(s.start(read, read, "list", failing(new Error("x"))));
  assert.equal(s.starting.keys().size, 0);
  await assert.rejects(
    s.start(read, read, "list", {
      read: async () => {
        throw new Error("x");
      },
    }),
  );
  assert.equal(s.starting.keys().size, 0);
  await assert.rejects(
    s.start(read, read, "list", failing(new TerminalError("x", true))),
  );
  assert.equal(s.starting.keys().size, 1);
});

test("without its issue-flow it says what to do", async (context) => {
  const s = setup(context);
  rmSync(join(s.main, ".agents/runner.json"));

  await assert.rejects(s.start(s.read([topic("list")])), /agent-kitchen/);
  assert.deepEqual(s.jobs, []);
  assert.equal(s.starting.keys().size, 0);
});

test("resumes the issue on its branch where the work is, without a slot", async (context) => {
  const s = setup(context);
  s.guard(s.api);
  const read = s.read(
    [
      topic("list", "in-progress", {
        repo: "acme/api",
        prs: [
          pr({ state: "MERGED", branch: "feat/old" }),
          pr({ number: 9, branch: "feat/7-list" }),
        ],
      }),
    ],
    { config: config({ repos: s.repos, slots: 1 }) },
  );

  assert.deepEqual(await s.resume(read), { ok: true });
  assert.deepEqual(await s.resume(read), no("starting"));

  assert.equal(s.jobs.length, 1);
  assert.equal(s.jobs[0].cwd, s.api);
  assert.deepEqual(s.jobs[0].argv.slice(-5), [
    "issue",
    "start",
    "7",
    "--resume",
    "feat/7-list",
  ]);
  s.starting.settle(buildBoard(read).cards);
  assert.equal(s.starting.keys().size, 1);
});

test("a branch with a strange name is left for issue-flow to ask", async (context) => {
  const s = setup(context);
  s.repos["acme/widgets"].permissions = "free";
  const read = s.read([
    topic("list", "in-progress", { prs: [pr({ branch: "x;$(id)" })] }),
  ]);

  await s.resume(read);
  assert.deepEqual(s.jobs[0].argv.slice(-4), ["issue", "start", "7", "--free"]);
});

test("does not resume one with a session, without an open PR or a guard", async (context) => {
  const s = setup(context);
  const open = topic("list", "in-progress", { prs: [pr()] });
  const read = s.read([open]);
  const merged = pr({ state: "MERGED" });

  for (const fresh of [
    s.read([open], { sessions: [session(s.main)] }),
    s.read([topic("list", "in-progress", { prs: [merged] })]),
    s.read([topic("list", "with-issue")]),
    s.read([]),
  ]) {
    assert.deepEqual(await s.resume(read, fresh), no("not-open"));
  }
  rmSync(join(s.main, ".claude"), { recursive: true });
  assert.deepEqual(await s.resume(read), no("no-guard"));
  assert.deepEqual(s.jobs, []);
});

const LIMIT = 600_000;

/** What a panel keeps of its starts in a folder of the test, and how to look at the file. */
function kept(context, port = 4999) {
  const s = mac(context);
  const file = join(s.tmp, "cache", "topics-board", "starts", `${port}.json`);
  const make = (now, other = port) =>
    new Starting(() => now, keptStarts(s.programs.env, other));
  return {
    make,
    file,
    write: (text) => {
      mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
      writeFileSync(file, text);
    },
  };
}

test("a panel that starts again remembers what it was opening", async (context) => {
  const k = kept(context);
  const first = k.make(1000);
  first.begin(KEY, "resume");
  first.begin("acme/widgets:cart", "start");
  first.begin("acme/widgets:gone", "start");
  first.end("acme/widgets:gone");
  assert.equal(statSync(k.file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(k.file, "..")), ["4999.json"]);

  const again = k.make(2000);
  assert.deepEqual([...again.keys()], [KEY, "acme/widgets:cart"]);
  assert.equal(again.begin(KEY, "start"), false);
  // NOTE: one that is resumed had its PR before.
  const card = (key) => ({ key, prs: [pr()], session: null });
  again.settle([card(KEY), card("acme/widgets:cart")]);
  assert.deepEqual([...k.make(3000).keys()], [KEY]);

  // NOTE: another panel, opened for a while in another port, has its own.
  assert.equal(k.make(3000, 4998).keys().size, 0);
  assert.equal(k.make(1000 + LIMIT).keys().size, 0);
});

for (const [name, text] of [
  ["is cut in half", '[["acme/widgets:list",{"at":10'],
  ["is not a list", '{"a":1}'],
  ["has other things", '[1,["a"],["b",{"at":"x","kind":"start"}],["c",null]]'],
  ["has another kind", '[["a",{"at":1000,"kind":"other"}]]'],
  ["is from later", '[["a",{"at":900000,"kind":"start"}]]'],
]) {
  test(`a file of starts that ${name} is as none`, (context) => {
    const k = kept(context);
    k.write(text);
    const starting = k.make(2000);
    assert.equal(starting.keys().size, 0);
    assert.equal(starting.begin(KEY, "start"), true);
    assert.deepEqual([...k.make(2000).keys()], [KEY]);
  });
}

test("without a place to keep them, they are only in memory", (context) => {
  const s = mac(context);
  writeFileSync(join(s.tmp, "file"), "");
  const env = { XDG_CACHE_HOME: join(s.tmp, "file") };
  const starting = new Starting(() => 1, keptStarts(env, 4999));
  assert.equal(starting.begin(KEY, "start"), true);
  assert.deepEqual([...starting.keys()], [KEY]);
});
