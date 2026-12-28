// Tests of what the page asks for and what it does with each answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Deeds } from "../dist/web/deeds.js";
import { browser, pageOf } from "./page-fakes.mjs";

const keyOf = (id) => `acme/widgets:${id}`;
const pathOf = (id, what) =>
  `/api/topics/${encodeURIComponent(keyOf(id))}/${what}`;

const cardOf = (id, closed = false) => ({
  key: keyOf(id),
  repo: "acme/widgets",
  title: `Tema ${id}`,
  section: closed ? "done" : "yours",
  reason: closed ? null : "to-close",
  steps: { closed },
  prs: [],
});

let time = 1_800_000_000_000;

/** A time later than every one before. */
const later = () => new Date((time += 1000)).toISOString();

/** What the server answers after reading the repo again. */
const boardOf = (...cards) => ({
  readAt: later(),
  repos: [
    { repo: "acme/other", readAt: later() },
    { repo: "acme/widgets", readAt: later() },
  ],
  cards,
  problems: [],
  settings: { slots: 3, terminal: "auto" },
  slots: { used: 0, total: 3 },
});

/** What it answers without reading that repo again: it dates every answer as of now. */
const again = (board, cards = board.cards) => ({
  ...board,
  readAt: later(),
  repos: board.repos.map((one) =>
    one.repo === "acme/widgets" ? one : { ...one, readAt: later() },
  ),
  cards,
});

const NOTHING = [200, { ignored: [], more: 0 }];
const CLOSED = [200, { ok: true, reason: null, message: "Cerrado." }];
const KEPT = [409, { ok: false, reason: "dirty", message: "Tiene cambios." }];

/** Closings answered by topic; one without an answer cannot be reached. */
function start(context, ids, answers = {}) {
  const b = browser(context, (path, { method = "GET" }) => {
    if (method === "GET") return NOTHING;
    const id = ids.find((one) => path === pathOf(one, "close"));
    if (answers[id] === undefined) throw new TypeError("down");
    return answers[id];
  });
  const page = pageOf(boardOf(...ids.map((id) => cardOf(id))));
  const looks = [];
  const deeds = new Deeds(page, () => looks.push(1));
  const states = () =>
    [...page.sheet.closings.results.values()].map(({ state }) => state);
  const ask = async (...asked) => {
    await deeds.ask(asked.map(keyOf));
    await b.pass(1000);
  };
  return { ...b, page, deeds, looks, states, ask };
}

test("closing several stops at what it does not know, and says it", async (context) => {
  const b = start(context, ["a", "b", "c", "d"], { a: CLOSED, d: CLOSED });
  await b.ask("a", "b", "c", "d");
  void b.deeds.confirm();
  await b.pass(120_000);

  assert.deepEqual(b.states(), ["closed", "unknown", "skipped", "skipped"]);
  assert.equal(b.asked(pathOf("c", "close"), "POST").length, 0);
  assert.equal(b.asked(pathOf("d", "close"), "POST").length, 0);
  assert.ok(b.looks.length > 0, "it looks for the panel");
  assert.match(b.page.failures.get(keyOf("b")), /No se sabe si se cerró/u);
  assert.equal(b.page.failures.has(keyOf("c")), false);

  b.page.show(boardOf(...["b", "c", "d"].map((id) => cardOf(id))));
  assert.deepEqual(b.states(), ["closed", "open", "skipped", "skipped"]);

  b.page.show(boardOf(cardOf("b", true), cardOf("c"), cardOf("d")));
  assert.deepEqual(b.states(), ["closed", "closed", "skipped", "skipped"]);
  assert.equal(b.page.failures.has(keyOf("b")), false);
});

test("a topic the board cannot tell about stays unknown", async (context) => {
  const b = start(context, ["a", "b"], {});
  await b.ask("a", "b");
  void b.deeds.confirm();
  await b.pass(120_000);
  const unknown = { ...cardOf("a"), steps: { closed: null } };
  b.page.show(boardOf(unknown, cardOf("b")));
  assert.deepEqual(b.states(), ["unknown", "skipped"]);
  b.page.show(boardOf(cardOf("b")));
  assert.deepEqual(b.states(), ["unknown", "skipped"]);
});

test("a repo not read again does not tell that a closing left it open", async (context) => {
  const b = start(context, ["a", "b"]);
  await b.ask("a", "b");
  void b.deeds.confirm();
  await b.pass(120_000);
  const before = b.page.board;
  b.page.show(again(before));
  assert.deepEqual(b.states(), ["unknown", "skipped"]);
  assert.match(b.page.failures.get(keyOf("a")), /No se sabe si se cerró/u);

  b.page.show(again(before, [cardOf("a", true), cardOf("b")]));
  assert.deepEqual(b.states(), ["closed", "skipped"], "its worktree is gone");
});

test("closing several goes on after one that is kept", async (context) => {
  const b = start(context, ["a", "b"], { a: KEPT, b: CLOSED });
  await b.ask("a", "b");
  await b.deeds.confirm();
  assert.deepEqual(b.states(), ["kept", "closed"]);
  assert.equal(b.page.failures.get(keyOf("a")), "Tiene cambios.");
  assert.deepEqual(b.page.told, ["1 tema cerrado, 1 sin cerrar"]);
  assert.deepEqual(b.page.torn, [keyOf("b")]);
});

test("closing one says when it does not know, until the board tells", async (context) => {
  const b = start(context, ["a"]);
  await b.ask("a");
  void b.deeds.confirm();
  await b.pass(120_000);
  assert.match(b.page.said.at(-1), /No se sabe si se cerró/u);
  assert.match(b.page.failures.get(keyOf("a")), /No se sabe si se cerró/u);
  assert.equal(b.page.settled.size, 0);

  b.page.show(boardOf(cardOf("a")));
  assert.match(b.page.failures.get(keyOf("a")), /Sigue abierto/u);
  b.page.show(boardOf(cardOf("a", true)));
  assert.equal(b.page.failures.size, 0);
  assert.equal(b.page.said.at(-1), "Se cerró «Tema a»");
});

test("the button that closes does nothing until it has been there for a moment", async (context) => {
  const b = start(context, ["a"], { a: CLOSED });
  await b.deeds.ask([keyOf("a")]);
  await b.pass(599);
  await b.deeds.confirm();
  assert.equal(b.asked(pathOf("a", "close"), "POST").length, 0);
  assert.equal(b.page.sheet.kind, "close");
  await b.pass(1);
  await b.deeds.confirm();
  assert.equal(b.asked(pathOf("a", "close"), "POST").length, 1);
});

test("what left the board or is no longer to close is not closed", async (context) => {
  const b = start(context, ["a", "b"], { a: CLOSED, b: CLOSED });
  await b.ask("a", "b");
  b.page.show(boardOf(cardOf("b")));
  await b.deeds.confirm();
  assert.equal(b.calls.filter(({ method }) => method === "POST").length, 0);
  await b.pass(600);
  await b.deeds.confirm();
  assert.equal(b.asked(pathOf("a", "close"), "POST").length, 0);
  assert.equal(b.asked(pathOf("b", "close"), "POST").length, 1);

  const alone = start(context, ["a"], { a: CLOSED });
  await alone.ask("a");
  alone.page.show(boardOf(cardOf("a", true)));
  await alone.pass(600);
  await alone.deeds.confirm();
  assert.equal(alone.calls.filter(({ method }) => method === "POST").length, 0);
});

test("starting a topic goes to where it works, and what refuses it stays said", async (context) => {
  let answer = [200, { ok: true, reason: null, message: "Se abrió." }];
  const b = browser(context, () => answer);
  const page = pageOf(boardOf());
  const deeds = new Deeds(page, () => {});
  await deeds.open("start", keyOf("a"));
  assert.equal(page.settled.get(keyOf("a")).action, "start");
  assert.deepEqual(
    [page.tab, page.said, page.busy.size],
    ["working", ["Se abrió."], 0],
  );

  answer = [409, { ok: false, reason: "full", message: "Cupo completo." }];
  await deeds.open("start", keyOf("b"));
  assert.equal(page.failures.get(keyOf("b")), "Cupo completo.");
  assert.equal(page.settled.has(keyOf("b")), false);
  assert.equal(b.calls.length, 2);
});

test("many touches of the slots are saved once", async (context) => {
  const b = browser(context, () => [
    200,
    { ok: true, reason: null, message: "Guardado." },
  ]);
  const page = pageOf(boardOf());
  const deeds = new Deeds(page, () => {});
  page.open({ kind: "settings", slots: 3 });
  for (const by of [1, 1, 1]) {
    deeds.slots(by);
    await b.pass(300);
  }
  await b.pass(600);
  assert.equal(b.asked("/api/config", "POST").length, 1);
  assert.deepEqual([page.board.settings.slots, page.board.slots.total], [6, 6]);
});
