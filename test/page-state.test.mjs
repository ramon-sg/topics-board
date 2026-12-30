// Tests of what the page works out from the data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../dist/board.js";
import {
  agoOf,
  boardOf,
  canResume,
  chosenGroup,
  closableKeys,
  countClosings,
  filterOf,
  isNewer,
  listedCards,
  sectionCards,
  splitDecisions,
  tallyOf,
  timeAgo,
  wayOut,
  withSettled,
} from "../dist/web/state.js";
import { input, pr, topic } from "./fake-mac.mjs";

const NOW = Date.parse("2027-01-10T12:00:00Z");
const MINUTE = 60_000;

const board = buildBoard(
  input([
    topic("ready", "in-progress", { prs: [pr({ attention: "ready" })] }),
    topic("stopped", "in-progress", { prs: [pr({ attention: "blocked" })] }),
    topic("going", "in-progress", { prs: [pr()] }),
    topic("free"),
    topic("waits", "blocked", { group: null }),
    topic("gone", "discarded"),
    topic("over", "done"),
  ]),
);

const view = {
  board,
  now: NOW,
  group: null,
  filter: "all",
  busy: new Map(),
};

const ids = (cards) => cards.map(({ id }) => id);
const find = (id) => board.cards.find((card) => card.id === id);
const toClose = { ...find("ready"), reason: "to-close" };

test("how long ago is said in the largest unit", () => {
  assert.deepEqual(
    [
      -5,
      59_999,
      6 * MINUTE,
      90 * MINUTE,
      30 * 60 * MINUTE,
      72 * 60 * MINUTE,
    ].map(timeAgo),
    [
      "hace un momento",
      "hace un momento",
      "hace 6 min",
      "hace 1 h",
      "hace 1 día",
      "hace 3 días",
    ],
  );
});

test("the age goes on after the board was read, and never backwards", () => {
  const one = find("ready");
  assert.equal(agoOf(one, view), ", hace 2 h");
  assert.equal(agoOf(one, { ...view, now: NOW + 60 * MINUTE }), ", hace 3 h");
  assert.equal(agoOf(one, { ...view, now: 0 }), ", hace 2 h");
  assert.equal(agoOf({ ...one, ageMs: null }, view), "");
});

test("a group that no longer exists is all of them", () => {
  assert.equal(chosenGroup(board, "acme/widgets:shop"), "acme/widgets:shop");
  assert.equal(chosenGroup(board, "acme/widgets:old"), null);
  assert.equal(chosenGroup(board, null), null);
});

test("what stopped goes before what is ready, and what is left to close last", () => {
  const cards = [toClose, ...board.cards.filter(({ id }) => id !== "going")];
  assert.deepEqual(
    sectionCards({ ...view, board: { ...board, cards } }, "yours").map(
      ({ reason }) => reason,
    ),
    ["blocked", "ready", "to-close"],
  );
});

test("the list has every topic once, and a group leaves out the loose ones", () => {
  assert.deepEqual(
    [...ids(listedCards(view))].sort(),
    [...ids(board.cards)].sort(),
  );
  const own = listedCards({ ...view, group: "acme/widgets:shop" });
  assert.equal(ids(own).includes("waits"), false);
  assert.deepEqual(ids(listedCards({ ...view, filter: "free" })), ["free"]);
});

test("a topic only left to close counts as done", () => {
  assert.equal(filterOf(toClose), "done");
  assert.equal(filterOf(find("ready")), "going");
  const human = { ...find("free"), section: "yours", needsHuman: true };
  assert.equal(filterOf(human), "free");
});

test("the discarded ones do not count", () => {
  assert.deepEqual(tallyOf(board.cards), {
    total: 6,
    done: 1,
    going: 3,
    yours: 2,
  });
});

test("only what is left to close and is not being closed can be closed together", () => {
  const cards = [toClose, { ...toClose, key: "acme/widgets:other" }];
  const all = { ...view, board: { ...board, cards } };
  assert.equal(closableKeys(all).length, 2);
  const busy = new Map([[toClose.key, "close"]]);
  assert.deepEqual(closableKeys({ ...all, busy }), ["acme/widgets:other"]);
});

test("a session is resumed only if it is not alive and a PR is open", () => {
  const one = find("ready");
  assert.equal(canResume(one), true);
  assert.equal(canResume({ ...one, session: { url: null } }), false);
  assert.equal(canResume({ ...one, prs: [] }), false);
  assert.equal(canResume({ ...one, prs: [pr({ state: "MERGED" })] }), false);
});

test("what was just started is being worked on until the board tells it", () => {
  const { key } = find("free");
  const settled = new Map([[key, { action: "start", at: NOW }]]);
  const place = (now) =>
    withSettled(board, settled, now).cards.find((card) => card.key === key);
  assert.deepEqual(
    [place(NOW).section, place(NOW).starting, place(NOW).canStart],
    ["working", true, false],
  );
  assert.equal(place(NOW + MINUTE).section, "next");
  assert.equal(find("free").section, "next");
});

test("what was just closed is done until the board tells it", () => {
  const settled = new Map([[toClose.key, { action: "close", at: NOW }]]);
  const state = { ...board, cards: [toClose] };
  const [closed] = withSettled(state, settled, NOW).cards;
  assert.deepEqual(
    [closed.section, closed.reason, closed.steps.closed],
    ["done", null, true],
  );
});

test("the decisions with risk are apart, in their order", () => {
  const all = [
    { title: "a", risk: null },
    { title: "b", risk: "x" },
    { title: "c", risk: "" },
    { title: "d", risk: "y" },
  ];
  const { risky, others } = splitDecisions(all);
  assert.deepEqual(
    [risky, others].map((some) => some.map(({ title }) => title)),
    [
      ["b", "d"],
      ["a", "c"],
    ],
  );
});

test("a board read before the one shown does not replace it", () => {
  const later = { readAt: "2027-01-10T12:00:01Z" };
  assert.equal(isNewer(board, null), true);
  assert.equal(isNewer(later, board), true);
  assert.equal(isNewer(board, later), false);
  assert.equal(isNewer(board, board), true);
});

test("closing several counts each result", () => {
  const closings = {
    keys: ["a", "b", "c"],
    results: new Map([
      ["a", { state: "closed", text: "" }],
      ["b", { state: "kept", text: "" }],
      ["c", { state: "closing" }],
    ]),
  };
  assert.deepEqual(countClosings(closings), {
    closed: 1,
    kept: 1,
    unknown: 0,
    left: 1,
  });
  const [a, b, c] = closings.keys;
  const cut = new Map([
    [a, { state: "unknown" }],
    [b, { state: "skipped" }],
    [c, { state: "open" }],
  ]);
  assert.deepEqual(countClosings({ ...closings, results: cut }), {
    closed: 0,
    kept: 2,
    unknown: 1,
    left: 0,
  });
  assert.equal(countClosings({ ...closings, results: null }).left, 3);
});

test("the page of a repo has only what is of its topics", () => {
  const base = input([]);
  const [data] = base.repos;
  const half = (repo, slug, topicKey) => ({
    repo,
    slug,
    topic: topicKey,
    title: slug,
    status: "open",
    issue: 1,
    pr: null,
    today: "",
    complete: "",
    meanwhile: "",
    revisit: { kind: "signal", text: "x", reason: null },
    due: false,
  });
  const whole = buildBoard({
    ...base,
    worktrees: { "acme/widgets": { path: "/w", worktrees: [] } },
    repos: [
      {
        ...data,
        topics: [
          topic("list", "in-progress", { prs: [pr({ attention: "ready" })] }),
          topic("api", "free", { repo: "acme/api" }),
        ],
        warnings: 1,
      },
      {
        ...data,
        repo: "acme/shop",
        topics: [topic("cart", "free", { repo: "acme/shop" })],
        concessions: [half("acme/shop", "later", "cart")],
        pendingStubs: [{ path: "a.ts", consumer: "cart", provider: "pay" }],
      },
      { repo: "acme/gone", problem: "No existe." },
    ],
  });
  const state = {
    ...whole,
    link: "https://mac.example:4790",
    repos: ["acme/widgets", "acme/shop", "acme/gone"].map((repo) => ({ repo })),
  };

  const widgets = boardOf(state, "acme/widgets");
  assert.deepEqual(ids(widgets.cards), ["list", "api"]);
  assert.deepEqual(
    widgets.groups.map(({ key }) => key),
    ["acme/widgets:shop"],
  );
  assert.deepEqual([widgets.concessions, widgets.stubs], [[], []]);
  assert.deepEqual(
    widgets.problems.map(({ repo }) => repo),
    ["acme/api", "acme/widgets"],
  );
  assert.equal(widgets.moreWaitingThanWorking, true);
  assert.equal(widgets.link, "https://mac.example:4790/widgets");
  assert.deepEqual(widgets.slots, state.slots);

  const shop = boardOf(state, "acme/shop");
  assert.deepEqual(ids(shop.cards), ["cart"]);
  assert.deepEqual([shop.concessions.length, shop.stubs.length], [1, 1]);
  assert.equal(shop.moreWaitingThanWorking, false);
  assert.deepEqual(
    boardOf(state, "acme/gone").problems.map(({ text }) => text),
    ["No existe."],
  );
});

test("without a repo in the address it goes to the last one, or to the first", () => {
  const some = {
    repos: [{ repo: "acme/widgets" }, { repo: "acme/shop" }],
    problems: [],
  };
  assert.equal(wayOut("/", some, null), "/widgets");
  assert.equal(wayOut("/", some, "acme/shop"), "/shop");
  assert.equal(wayOut("/", some, "acme/gone"), "/widgets");
  assert.equal(wayOut("/shop", some, "acme/widgets"), null);
  assert.equal(wayOut("/", { repos: [], problems: [] }, null), null);
});
