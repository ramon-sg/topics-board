// Tests of `buildBoard`, which is pure: everything here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../dist/board.js";
import { findPlaces } from "../dist/places.js";

const NOW = new Date("2027-01-10T12:00:00Z");
const HOUR = 3_600_000;

const pr = (more = {}) => ({
  number: 8,
  url: "https://github.com/acme/widgets/pull/8",
  state: "OPEN",
  draft: false,
  attention: null,
  branch: "feat/list",
  updatedAt: "2027-01-10T10:00:00Z",
  mergedAt: null,
  ...more,
});

const merged = (more = {}) =>
  pr({ state: "MERGED", mergedAt: "2027-01-10T09:00:00Z", ...more });

const issue = (labels = ["topic"]) => ({
  number: 7,
  url: "https://github.com/acme/widgets/issues/7",
  labels,
});

const topic = (id, state = "free", more = {}) => ({
  id,
  group: "shop",
  title: `Tema ${id}`,
  summary: `Resumen ${id}`,
  repo: "acme/widgets",
  doneWhen: `Listo ${id}`,
  state,
  issue: ["free", "blocked", "unread"].includes(state) ? null : issue(),
  prs: [],
  waitingFor: [],
  unblocks: [],
  ...more,
});

const group = (id = "shop") => ({
  id,
  title: `Grupo ${id}`,
  goal: "Vender.",
  outOfScope: "Envíos.",
  order: "",
  guidelines: {
    prioritize: "Lo simple.",
    sources: "La guía.",
    neverConcede: "Pagos.",
    stopAndAsk: "Precios.",
  },
});

const repo = (topics, more = {}) => ({
  repo: "acme/widgets",
  dataVersion: 3,
  groups: [group()],
  topics,
  concessions: [],
  pendingStubs: [],
  problems: 0,
  rejected: [],
  warnings: 0,
  ...more,
});

const session = (more = {}) => ({
  cwd: "/work/widgets",
  name: "other",
  remoteId: null,
  waiting: false,
  startedAt: 1,
  ...more,
});

const worktree = (branch, path = `/work/wt/${branch}`) => ({
  path,
  branch,
  lock: null,
});

const input = (repos, more = {}) => ({
  repos,
  sessions: [],
  worktrees: {
    "acme/widgets": { path: "/work/widgets", worktrees: [] },
    "acme/api": { path: "/work/api", worktrees: [] },
  },
  workspaces: [],
  starting: new Set(),
  config: {
    slots: 10,
    port: 4999,
    terminal: "auto",
    tailscale: false,
    startAtLogin: false,
    repos: {
      "acme/widgets": { path: "/work/widgets", permissions: "auto" },
      "acme/api": { path: "/work/api", permissions: "auto" },
    },
    repoProblems: {},
    names: ["acme/widgets", "acme/gadgets"],
  },
  now: NOW,
  home: "/home/ana",
  ...more,
});

const checkouts = (worktrees) => ({
  worktrees: { "acme/widgets": { path: "/work/widgets", worktrees } },
});

/** The only card of a board with one topic. */
const cardOf = (one, more = {}, { others = [], ...repoMore } = {}) => {
  const { cards } = buildBoard(input([repo([one, ...others], repoMore)], more));
  assert.equal(cards.length, 1 + others.length);
  return cards[0];
};

const place = ({ section, reason }) => [section, reason];

test("a PR marked ready or blocked waits for you", () => {
  for (const attention of ["ready", "blocked"]) {
    const card = cardOf(
      topic("list", "in-progress", { prs: [pr({ attention })] }),
    );
    assert.deepEqual(place(card), ["yours", attention]);
  }
});

test("a session that waits is yours, without changing the state", () => {
  const card = cardOf(topic("list", "in-progress", { prs: [pr()] }), {
    ...checkouts([worktree("feat/list")]),
    sessions: [
      session({
        cwd: "/work/wt/feat/list/src",
        waiting: true,
        remoteId: "session_01Abc",
      }),
    ],
  });

  assert.deepEqual(place(card), ["yours", "session-waiting"]);
  assert.equal(card.state, "in-progress");
  assert.deepEqual(card.session, {
    url: "https://claude.ai/code/session_01Abc",
    waiting: true,
  });
});

test("a merged topic with its worktree or its terminal open is to close", () => {
  const done = topic("list", "done", { prs: [merged()] });
  const terminal = { ref: "w:1", title: "list", cwd: "/work/widgets" };

  const byWorktree = cardOf(done, checkouts([worktree("feat/list")]));
  const byTerminal = cardOf(done, { workspaces: [terminal] });
  const discarded = cardOf(topic("list", "discarded"), {
    workspaces: [terminal],
  });

  for (const card of [byWorktree, byTerminal, discarded]) {
    assert.deepEqual(place(card), ["yours", "to-close"]);
  }
  assert.equal(byWorktree.steps.closed, false);
  assert.deepEqual(place(cardOf(done)), ["done", null]);
  assert.equal(cardOf(done).steps.closed, true);
});

test("a merged PR with its issue still open is being worked on", () => {
  const card = cardOf(topic("list", "in-progress", { prs: [merged()] }), {
    ...checkouts([worktree("feat/list")]),
    workspaces: [{ ref: "w:1", title: "list", cwd: "/work/widgets" }],
  });

  assert.deepEqual(place(card), ["working", null]);
  assert.equal(card.steps.merged, true);
  assert.equal(card.steps.closed, false);
});

test("what is not of the topic does not make it to close", () => {
  const done = topic("list", "done", { prs: [merged()] });
  const elsewhere = { ref: "w:1", title: "list", cwd: "/work/widgets-old" };
  const titled = { ref: "w:2", title: "lists", cwd: "/work/widgets" };
  const next = topic("list", "in-progress", {
    prs: [merged(), pr({ number: 9, branch: "feat/list-2" })],
  });

  assert.equal(
    cardOf(done, { workspaces: [elsewhere, titled] }).section,
    "done",
  );
  assert.equal(
    cardOf(done, checkouts([worktree("feat/other")])).section,
    "done",
  );
  assert.equal(
    cardOf(next, checkouts([worktree("feat/list")])).section,
    "working",
  );
});

test("a done topic does not claim the worktree another topic works in", () => {
  const done = topic("list", "done", { prs: [merged()] });
  const sections = (other, sessions = []) =>
    buildBoard(
      input([repo([done, other])], {
        ...checkouts([worktree("feat/list")]),
        sessions,
      }),
    ).cards.map(({ section, hasWorktree }) => [section, hasWorktree]);

  assert.deepEqual(
    sections(topic("cart", "in-progress", { prs: [pr({ number: 9 })] })),
    [
      ["done", false],
      ["working", true],
    ],
  );
  const cart = topic("cart", "with-issue");
  const inside = session({ cwd: "/work/wt/feat/list/src", name: "cart" });
  assert.deepEqual(sections(cart, [inside])[0], ["done", false]);
  assert.deepEqual(sections(cart)[0], ["yours", true]);
  assert.deepEqual(sections(cart, [{ ...inside, name: "list" }])[0], [
    "yours",
    true,
  ]);
});

test("without the worktrees of a repo it does not say its topics are closed", () => {
  const done = topic("list", "done", { prs: [merged()] });
  const elsewhere = topic("cart", "discarded", { repo: "acme/gone" });
  const board = buildBoard(
    input(
      [
        repo([done], { groups: [group("shop")] }),
        repo([{ ...elsewhere, group: "store" }], {
          repo: "acme/api",
          groups: [group("store")],
        }),
      ],
      { worktrees: { "acme/api": { path: "/work/api", worktrees: [] } } },
    ),
  );

  assert.deepEqual(
    board.cards.map(({ steps }) => steps.closed),
    [null, null],
  );
  assert.deepEqual(
    board.groups.map(({ finished }) => finished),
    [false, false],
  );
  assert.deepEqual(
    board.problems.map(({ repo: name, unread }) => [name, unread]),
    [
      ["acme/widgets", false],
      ["acme/gone", false],
    ],
  );
  assert.match(board.problems[0].text, /git worktree list/);
  assert.match(board.problems[1].text, /no está en board\.json/);
  assert.match(board.problems[1].text, /issue-flow topics register/);
});

test("a session that ties between topics goes to none", () => {
  const twice = [
    repo([topic("list", "in-progress", { prs: [pr()] })]),
    repo(
      [topic("list", "in-progress", { prs: [pr()], repo: "acme/widgets" })],
      { repo: "acme/api" },
    ),
  ];
  for (const one of [
    session({ name: "list" }),
    session({ cwd: "/work/wt/feat/list" }),
  ]) {
    const { cards } = buildBoard(
      input(twice, {
        worktrees: {
          "acme/widgets": {
            path: "/work/widgets",
            worktrees: [worktree("feat/list")],
          },
          "acme/api": { path: "/work/api", worktrees: [] },
        },
        sessions: [one],
      }),
    );
    assert.deepEqual(
      cards.map((card) => card.session),
      [null, null],
    );
  }
});

test("counts once each topic it unblocks, also of other repos, but not the finished", () => {
  const { cards } = buildBoard(
    input([
      repo([
        topic("list", "free", {
          unblocks: ["cart", "acme/widgets:cart", "Acme/API:pay", "old"],
        }),
        topic("cart", "blocked", { unblocks: ["acme/api:pay"] }),
        topic("old", "done", { unblocks: ["ship"] }),
        topic("ship", "blocked"),
      ]),
      repo(
        [
          topic("pay", "blocked", { unblocks: ["send", "acme/widgets:list"] }),
          topic("send", "blocked"),
          topic("cart", "discarded"),
        ],
        { repo: "acme/api" },
      ),
    ]),
  );

  assert.equal(cards[0].unblocks, 3);
});

test("a terminal that two topics may claim makes neither to close", () => {
  const shared = (state) =>
    topic("list", state, { repo: "acme/shared", group: null });
  const board = buildBoard(
    input(
      [
        repo([shared("done")]),
        repo([shared("in-progress")], { repo: "acme/api" }),
      ],
      {
        worktrees: { "acme/shared": { path: "/work/shared", worktrees: [] } },
        workspaces: [{ ref: "w:1", title: "list", cwd: "/work/shared" }],
      },
    ),
  );

  assert.deepEqual(
    board.cards.map(({ section }) => section),
    ["done", "working"],
  );
});

test("with data of version 2 it never offers to close", () => {
  const old = merged({ branch: null, updatedAt: null, mergedAt: null });
  const card = cardOf(
    topic("list", "done", { prs: [old] }),
    {
      ...checkouts([worktree("feat/list"), worktree(null, "/work/wt/x")]),
      workspaces: [{ ref: "w:1", title: "list", cwd: "/work/widgets" }],
    },
    { dataVersion: 2 },
  );

  assert.deepEqual(place(card), ["done", null]);
  assert.equal(card.ageMs, null);
  assert.equal(card.steps.closed, null);
});

test("a finished topic does not claim the worktree of a branch that stays", () => {
  const at = Date.parse(merged().mergedAt);
  const claims = (branch, { checkout, others = [], state = "MERGED" } = {}) =>
    cardOf(
      topic("list", state === "OPEN" ? "in-progress" : "done", {
        prs: [state === "OPEN" ? pr({ branch }) : merged({ branch })],
      }),
      {
        worktrees: {
          "acme/widgets": {
            path: "/r/widgets",
            defaultBranch: "stable",
            worktrees: [
              {
                path: "/r/wt",
                branch,
                lock: null,
                pushedAt: null,
                ...checkout,
              },
            ],
          },
        },
      },
      { others },
    ).hasWorktree;

  assert.equal(claims("feat/list"), true);
  for (const branch of [
    "stable",
    "main",
    "master",
    "develop",
    "Development",
    "staging",
    "release/2.1",
  ]) {
    assert.equal(claims(branch), false, branch);
    // NOTE: with its PR open, it is where the work happens.
    assert.equal(claims(branch, { state: "OPEN" }), true, branch);
  }
  for (const branch of ["feat/main", "fix/release", "develop-list"]) {
    assert.equal(claims(branch), true, branch);
  }

  // NOTE: with commits after the merge that are on GitHub, someone goes on there.
  assert.equal(
    claims("feat/list", { checkout: { pushedAt: at + 1000 } }),
    false,
  );
  assert.equal(
    claims("feat/list", { checkout: { pushedAt: at - 1000 } }),
    true,
  );

  const cart = topic("cart", "done", { prs: [merged({ number: 9 })] });
  assert.equal(claims("feat/list", { others: [cart] }), false);
});

test("in progress or with an issue is being worked on", () => {
  assert.deepEqual(
    place(cardOf(topic("list", "in-progress", { prs: [pr()] }))),
    ["working", null],
  );
});

test("a topic with an issue that nobody works on can be started again", () => {
  const alone = cardOf(topic("list", "with-issue"));
  assert.deepEqual([...place(alone), alone.canStart], ["next", null, true]);
  const merged = { state: "MERGED", mergedAt: "2027-01-10T09:00:00Z" };
  const before = cardOf(topic("list", "with-issue", { prs: [pr(merged)] }));
  assert.deepEqual([before.section, before.canStart], ["next", true]);

  for (const [name, card] of [
    [
      "a live session",
      cardOf(topic("list", "with-issue"), {
        sessions: [session({ name: "list" })],
      }),
    ],
    [
      "being started",
      cardOf(topic("list", "with-issue"), {
        starting: new Set(["acme/widgets:list"]),
      }),
    ],
    ["an open PR", cardOf(topic("list", "with-issue", { prs: [pr()] }))],
  ]) {
    assert.deepEqual([card.section, card.canStart], ["working", false], name);
  }

  const asks = cardOf(topic("list", "with-issue"), {
    sessions: [session({ name: "list", waiting: true })],
  });
  assert.deepEqual(place(asks), ["yours", "session-waiting"]);
  assert.equal(asks.canStart, false);
});

test("a free topic is next and can start; one being started cannot", () => {
  const free = cardOf(topic("list"));
  const starting = cardOf(topic("list"), {
    starting: new Set(["acme/widgets:list"]),
  });
  const open = cardOf(topic("list"), { sessions: [session({ name: "list" })] });

  assert.deepEqual(place(free), ["next", null]);
  assert.equal(free.canStart, true);
  assert.equal(starting.section, "working");
  assert.equal(starting.starting, true);
  for (const card of [starting, open]) assert.equal(card.canStart, false);
});

test("blocked, unread and discarded topics go where they belong", () => {
  const discarded = cardOf(topic("list", "discarded"));

  assert.deepEqual(place(cardOf(topic("list", "blocked"))), ["blocked", null]);
  assert.deepEqual(place(cardOf(topic("list", "unread"))), [
    "blocked",
    "unread",
  ]);
  assert.deepEqual(place(discarded), ["done", null]);
  assert.equal(discarded.state, "discarded");
});

test("a topic for a person is yours only when it can be done", () => {
  const human = { issue: issue(["topic", "Needs-Human"]) };
  const ready = cardOf(topic("publish", "with-issue", human));
  const working = cardOf(
    topic("publish", "in-progress", { ...human, prs: [pr()] }),
  );

  assert.deepEqual(place(ready), ["yours", null]);
  assert.equal(ready.needsHuman, true);
  assert.equal(ready.canStart, false);
  assert.equal(working.section, "working");
  assert.equal(cardOf(topic("publish", "done", human)).section, "done");
});

test("a topic of another repo is shown once, in the group of its main repo", () => {
  const board = buildBoard(
    input([
      repo([topic("cart", "free", { repo: "acme/api" })]),
      repo([], { repo: "acme/api", groups: [] }),
    ]),
  );

  assert.equal(board.cards.length, 1);
  const [card] = board.cards;
  assert.equal(card.key, "acme/widgets:cart");
  assert.equal(card.mainRepo, "acme/widgets");
  assert.equal(card.repo, "acme/api");
  assert.equal(card.group, "acme/widgets:shop");
  assert.deepEqual(board.problems, []);
});

test("the key of a topic always starts with the repo that lists it", () => {
  const { cards } = buildBoard(
    input([
      repo([topic("acme/api:list")]),
      repo([topic("list")], { repo: "acme/api" }),
    ]),
  );

  assert.deepEqual(
    cards.map(({ key }) => key),
    ["acme/widgets:acme/api:list", "acme/api:list"],
  );
});

test("what was left out of a repo is told", () => {
  const { problems } = buildBoard(
    input([repo([topic("list")], { rejected: ["topics[1].id"] })]),
  );

  assert.equal(problems.length, 1);
  assert.equal(problems[0].unread, false);
  assert.match(problems[0].text, /1.*topics\[1\]\.id.*issue-flow topics check/);
});

test("a finished group is told apart, and one still to close is not finished", () => {
  const board = buildBoard(
    input(
      [
        repo(
          [
            topic("a", "done", { prs: [merged()] }),
            topic("b", "discarded"),
            topic("c", "done", {
              group: "store",
              prs: [merged({ branch: "feat/c" })],
            }),
            topic("d", "free", { group: "store" }),
          ],
          { groups: [group("shop"), group("store"), group("empty")] },
        ),
      ],
      checkouts([worktree("feat/c")]),
    ),
  );

  assert.deepEqual(
    board.groups.map(({ key, finished }) => [key, finished]),
    [
      ["acme/widgets:shop", true],
      ["acme/widgets:store", false],
      ["acme/widgets:empty", false],
    ],
  );
  assert.deepEqual(board.groups[0].progress, {
    total: 2,
    done: 1,
    discarded: 1,
    yours: 0,
    working: 0,
    next: 0,
    blocked: 0,
  });
  assert.equal(board.groups[1].progress.yours, 1);
  assert.equal(board.groups[0].guidelines.neverConcede, "Pagos.");
});

test("says when more topics wait for your ok than are worked on", () => {
  const ready = (id) =>
    topic(id, "in-progress", { prs: [pr({ attention: "ready" })] });
  const working = topic("w", "in-progress", { prs: [pr()] });
  const waits = (...topics) =>
    buildBoard(input([repo(topics)])).moreWaitingThanWorking;

  assert.equal(waits(ready("a"), ready("b"), working), true);
  assert.equal(waits(ready("a"), working), false);
  assert.equal(waits(), false);
});

test("the slots count what is in progress and what is starting, once each", () => {
  const board = buildBoard(
    input(
      [
        repo([
          topic("a", "in-progress", { prs: [pr({ attention: "ready" })] }),
          topic("b", "in-progress", { prs: [pr()] }),
          topic("c", "with-issue"),
          topic("d"),
        ]),
        repo([topic("a", "in-progress", { repo: "acme/api", group: null })], {
          repo: "acme/api",
          groups: [],
        }),
      ],
      { starting: new Set(["acme/widgets:b", "acme/widgets:d"]) },
    ),
  );

  assert.deepEqual(board.slots, { used: 4, total: 10 });
});

test("a topic with an issue uses a slot only while its session is alive", () => {
  const topics = [
    topic("a", "with-issue"),
    topic("b", "with-issue"),
    topic("c", "with-issue"),
    topic("d"),
  ];
  const { slots } = buildBoard(
    input([repo(topics)], {
      sessions: ["a", "b", "d"].map((name) => session({ name })),
      starting: new Set(["acme/widgets:b"]),
    }),
  );

  assert.equal(slots.used, 2);
});

test("the home folder is shown as ~ in everything the board carries", () => {
  const base = input([
    {
      repo: "acme/gone",
      problem:
        "Falta /home/ana/gone, no /home/anabel. Mira https://example.com/a/b y docs/topics.",
    },
    repo([
      topic("list", "free", {
        summary: "Agrega /orders y lee file:///home/ana/x",
      }),
    ]),
  ]);
  base.config.names = ["acme/bad"];
  base.config.repoProblems = {
    "acme/bad": "En /home/ana/.config/agent-kitchen/board.json, mal.",
  };

  const { problems, cards } = buildBoard(base);

  assert.deepEqual(
    problems.map(({ text }) => text),
    [
      "En board.json, mal.",
      "Falta ~/gone, no (ruta). Mira https://example.com/a/b y docs/topics.",
    ],
  );
  assert.equal(cards[0].summary, "Agrega /orders y lee file://~/x");
  assert.equal(cards[0].issue, null);
});

test("one session serves one topic, and the newest of a topic wins", () => {
  const topics = [
    topic("list", "in-progress", { prs: [pr()] }),
    topic("cart", "in-progress", { prs: [pr({ branch: "feat/cart" })] }),
  ];
  const sessions = [
    // NOTE: named as the other topic, but it works in the worktree of `list`.
    session({ cwd: "/work/wt/feat/list", name: "cart", remoteId: "session_a" }),
    session({ name: "list", startedAt: 9, remoteId: "session_b" }),
    session({ cwd: "/work/other", name: "cart", remoteId: "session_c" }),
  ];
  const { cards } = buildBoard(
    input([repo(topics)], {
      ...checkouts([worktree("feat/list")]),
      sessions,
    }),
  );

  assert.equal(cards[0].session.url, "https://claude.ai/code/session_b");
  assert.equal(cards[1].session, null);
});

test("a session in the main checkout is not of the topic whose branch is there", () => {
  const card = cardOf(topic("list", "in-progress", { prs: [pr()] }), {
    sessions: [session()],
  });

  assert.equal(card.session, null);
  assert.equal(card.hasWorktree, false);
});

test("a card carries what waits, what it unblocks, its age and its steps", () => {
  const topics = [
    topic("list", "in-progress", {
      prs: [pr()],
      unblocks: ["cart"],
    }),
    topic("cart", "blocked", {
      waitingFor: ["list"],
      unblocks: ["pay", "ship"],
    }),
    topic("pay", "blocked", { waitingFor: ["cart"], unblocks: ["ship"] }),
    topic("ship", "blocked", {
      waitingFor: ["cart", "pay", "gone"],
      unblocks: ["list"],
    }),
  ];
  const { cards, readAt } = buildBoard(input([repo(topics)]));
  const [list, , , ship] = cards;

  assert.equal(readAt, NOW.toISOString());
  assert.equal(list.unblocks, 3);
  assert.equal(list.ageMs, 2 * HOUR);
  assert.deepEqual(list.steps, {
    issue: true,
    pr: true,
    merged: false,
    closed: false,
  });
  assert.deepEqual(ship.waitingFor, [
    { key: "acme/widgets:cart", title: "Tema cart" },
    { key: "acme/widgets:pay", title: "Tema pay" },
    { key: "acme/widgets:gone", title: "gone" },
  ]);
});

test("lists the open concessions once, the due ones first, and the stubs", () => {
  const concession = (slug, more = {}) => ({
    slug,
    title: `Concesión ${slug}`,
    topic: "list",
    issue: 7,
    pr: 0,
    status: "open",
    today: "Hoy",
    complete: "Completo",
    meanwhile: "Mientras",
    revisit: { kind: "signal", text: "Se quejan", reason: null },
    due: false,
    repo: "acme/widgets",
    ...more,
  });
  const board = buildBoard(
    input([
      repo([], {
        repo: "acme/api",
        groups: [],
        concessions: [
          concession("far", {
            topic: "acme/widgets:cart",
            repo: "acme/api",
          }),
        ],
      }),
      repo([topic("list"), topic("cart", "free", { repo: "acme/api" })], {
        concessions: [
          concession("near"),
          concession("paid", { status: "paid" }),
          concession("far", {
            topic: "cart",
            repo: "acme/api",
            due: true,
            revisit: { kind: "topic", id: "list", reason: "Hace falta" },
          }),
        ],
        pendingStubs: [
          { path: "src/a.stub.ts", consumer: "list", provider: "cart" },
        ],
      }),
    ]),
  );

  assert.deepEqual(
    board.concessions.map(({ key, due }) => [key, due]),
    [
      ["acme/api:far", true],
      ["acme/widgets:near", false],
    ],
  );
  const [far, near] = board.concessions;
  assert.deepEqual(far.topic, { key: "acme/widgets:cart", title: "Tema cart" });
  assert.equal(far.group, "acme/widgets:shop");
  assert.deepEqual(far.revisit, {
    kind: "topic",
    topic: { key: "acme/widgets:list", title: "Tema list" },
    reason: "Hace falta",
  });
  assert.equal(near.pr, null);
  assert.deepEqual(board.stubs, [
    {
      repo: "acme/widgets",
      path: "src/a.stub.ts",
      group: "acme/widgets:shop",
      consumer: { key: "acme/widgets:list", title: "Tema list" },
      provider: { key: "acme/widgets:cart", title: "Tema cart" },
    },
  ]);
});

test("every repo with a problem is told, also those of the settings", () => {
  const base = input([
    { repo: "acme/gone", problem: "No existe." },
    repo([topic("list")], { problems: 2, warnings: 1 }),
  ]);
  base.config.names = ["acme/bad"];
  base.config.repoProblems = { "acme/bad": "Mal escrito." };

  const { problems, cards } = buildBoard(base);

  assert.equal(cards.length, 1);
  assert.deepEqual(problems.slice(0, 2), [
    {
      repo: "acme/bad",
      tellIn: ["acme/bad"],
      unread: true,
      text: "Mal escrito.",
    },
    {
      repo: "acme/gone",
      tellIn: ["acme/gone"],
      unread: true,
      text: "No existe.",
    },
  ]);
  assert.deepEqual(
    problems.slice(2).map(({ repo: name, unread }) => [name, unread]),
    [
      ["acme/widgets", false],
      ["acme/widgets", false],
    ],
  );
  assert.match(problems[2].text, /2.*issue-flow topics check/);
  assert.match(problems[3].text, /issue-flow topics list/);
});

test("the board has no folders nor names of the sessions; the places do", () => {
  const all = input([repo([topic("list", "in-progress", { prs: [pr()] })])], {
    ...checkouts([worktree("feat/list")]),
    sessions: [
      session({ cwd: "/work/wt/feat/list", name: "secret-name", pid: 987654 }),
      session({ cwd: "/work/private", name: "private-name" }),
    ],
    workspaces: [{ ref: "w:1", title: "list", cwd: "/work/widgets" }],
  });

  assert.doesNotMatch(
    JSON.stringify(buildBoard(all)),
    /\/work|secret-name|private-name|987654|"pid"/,
  );
  assert.deepEqual(findPlaces(all).get("acme/widgets:list"), {
    id: "list",
    mainRepo: "acme/widgets",
    mainCheckout: "/work/widgets",
    repo: "acme/widgets",
    checkout: "/work/widgets",
    worktree: worktree("feat/list"),
    workspaces: ["w:1"],
    session: all.sessions[0],
  });
});

test("a repo with its own problem does not hide from another why its topics cannot start", () => {
  const base = input([repo([topic("api", "free", { repo: "acme/api" })])], {
    worktrees: {},
  });
  base.config = {
    ...base.config,
    names: ["acme/widgets", "acme/api"],
    repoProblems: { "acme/api": "Mal escrito." },
  };
  const { problems } = buildBoard(base);

  assert.deepEqual(
    problems.map(({ repo: name, tellIn }) => [name, tellIn]),
    [
      ["acme/api", ["acme/api"]],
      ["acme/api", ["acme/widgets"]],
    ],
  );
});
