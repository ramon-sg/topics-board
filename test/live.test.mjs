// Tests of the connection of the page with the panel, with a false browser and clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, Live } from "../dist/web/live.js";
import { browser } from "./page-fakes.mjs";

const BOARD = { readAt: "2027-01-10T12:00:00Z", cards: [] };

/** Starts it and writes down what it tells. */
function start(context, answer) {
  const b = browser(context, answer);
  const told = [];
  const live = new Live({
    board: () => told.push("board"),
    found: () => told.push("found"),
    lost: (reason) => told.push(`lost ${reason}`),
  });
  live.start();
  return { ...b, told, live };
}

const boardOr = (board) => (path) =>
  path === "/api/board" ? board() : [200, { ok: true }];

test("a first read that fails is told, and asked again until it works", async (context) => {
  let works = false;
  const b = start(
    context,
    boardOr(() => (works ? [200, BOARD] : [500, { error: "No se lee." }])),
  );
  await b.breathe();
  assert.deepEqual(b.told, ["lost No se lee."]);

  await b.pass(45_000);
  assert.equal(b.told.includes("found"), false, "a beat hides the reason");
  const tries = b.asked("/api/board").map(({ at }) => at);
  assert.ok(tries.length >= 5, String(tries.length));
  const gaps = tries.slice(1).map((at, index) => at - tries[index]);
  assert.deepEqual(gaps.slice(0, 4), [1000, 2000, 4000, 8000]);
  assert.equal(b.sources.length, 1, "the notices were fine");

  works = true;
  await b.pass(30_000);
  assert.deepEqual(b.told.slice(-2), ["board", "found"]);
  const { length } = b.asked("/api/board");
  b.source().send("beat");
  await b.pass(20_000);
  assert.equal(b.asked("/api/board").length, length, "nothing more to ask");
});

test("a panel that answers again is found by a beat if nobody said why it failed", async (context) => {
  let isUp = true;
  const b = start(context, () => {
    if (!isUp) throw new TypeError("down");
    return [200, BOARD];
  });
  await b.breathe();
  isUp = false;
  await b.pass(30_000);
  assert.equal(b.told.at(-1), "lost null");
  assert.equal(b.sources[0].closed, true);
  isUp = true;
  await b.pass(40_000);
  assert.equal(b.told.at(-1), "found");
  assert.equal(b.source().closed, false);
});

test("an answer that is not of the panel is as if it were not there", async (context) => {
  const b = start(context, () => [502, "Bad gateway"]);
  await b.breathe();
  assert.deepEqual(b.told, ["lost null"]);
});

test("a read that fails after something newer came is ignored", async (context) => {
  let fail;
  let count = 0;
  const b = start(
    context,
    boardOr(() => {
      count += 1;
      return count === 1
        ? new Promise((_resolve, reject) => (fail = reject))
        : [200, BOARD];
    }),
  );
  await b.breathe();
  b.source().send("board", BOARD);
  fail(new TypeError("slow"));
  await b.breathe();
  assert.deepEqual(b.told, ["board", "found"]);
  assert.equal(b.source().closed, false);
});

test("notices that stop beating are opened again, and those that beat are not", async (context) => {
  const b = start(context, () => [200, BOARD]);
  for (let index = 0; index < 6; index += 1) {
    await b.pass(25_000);
    b.source().send("beat");
  }
  assert.equal(b.sources.length, 1);
  await b.pass(95_000);
  assert.equal(b.sources.length, 2);
  assert.equal(b.sources[0].closed, true);
});

test("the notices are opened again after being refused, each time later", async (context) => {
  const b = start(context, () => [200, BOARD]);
  await b.breathe();
  for (const wait of [1000, 2000, 4000]) {
    const { length } = b.sources;
    b.source().send("error");
    await b.pass(wait - 1);
    assert.equal(b.sources.length, length);
    await b.pass(1);
    assert.equal(b.sources.length, length + 1);
  }
  assert.equal(b.told.includes("lost null"), false);
});

test("a page seen again after a while opens its notices again", async (context) => {
  const b = start(context, () => [200, BOARD]);
  await b.breathe();
  document.hidden = true;
  b.fire("visibilitychange");
  b.sleep(600_000);
  document.hidden = false;
  b.fire("visibilitychange");
  await b.breathe();
  assert.equal(b.sources.length, 2);
  assert.equal(b.asked("/api/board").length, 2);
});

/** Hides the page or shows it. */
function hide(b, hidden) {
  document.hidden = hidden;
  b.fire("visibilitychange");
}

test("a page hidden for a minute stops listening, and says nothing", async (context) => {
  const b = start(context, () => [200, BOARD]);
  await b.breathe();
  hide(b, true);
  await b.pass(59_000);
  assert.equal(b.source().closed, false);
  await b.pass(1000);
  assert.equal(b.source().closed, true);
  const before = [b.calls.length, b.sources.length, b.told.length];
  await b.pass(3_600_000);
  b.fire("online");
  await b.pass(60_000);
  assert.deepEqual([b.calls.length, b.sources.length, b.told.length], before);

  hide(b, false);
  assert.equal(b.source().closed, false, "at once");
  assert.equal(b.sources.length, before[1] + 1);
  await b.pass(60_000);
  assert.ok(!b.told.some((one) => one.startsWith("lost")), b.told.join());
});

for (const [name, event] of [
  ["focus"],
  ["online"],
  ["pageshow", { persisted: false }],
  ["pageshow", { persisted: true }],
]) {
  const title = `${name}${event ? ` (persisted: ${event.persisted})` : ""}`;

  test(`${title} wakes a page that is seen, though nobody said so`, async (context) => {
    const b = start(context, () => [200, BOARD]);
    await b.breathe();
    hide(b, true);
    await b.pass(61_000);
    const { length } = b.sources;
    b.fire(name, event);
    await b.breathe();
    assert.equal(b.sources.length, length, "still hidden");

    document.hidden = false;
    b.fire(name, event);
    assert.equal(b.sources.length, length + 1);
    assert.equal(b.source().closed, false);
    b.fire("visibilitychange");
    assert.equal(b.sources.length, length + 1, "only once");
    await b.pass(5000);
    assert.equal(b.source().closed, false);
    assert.ok(!b.told.some((one) => one.startsWith("lost")), b.told.join());
  });
}

test("a page seen again without a word does not go to rest", async (context) => {
  const b = start(context, () => [200, BOARD]);
  await b.breathe();
  hide(b, true);
  await b.pass(40_000);
  b.source().send("beat");
  document.hidden = false;
  await b.pass(25_000);
  assert.equal(b.source().closed, false);
});

test("a page that rests and is seen wakes by itself in a while", async (context) => {
  const b = start(context, () => [200, BOARD]);
  await b.breathe();
  hide(b, true);
  await b.pass(61_000);
  document.hidden = false;
  await b.pass(30_000);
  assert.equal(b.source().closed, false);
});

test("one hidden for less goes on with the same notices", async (context) => {
  const b = start(context, () => [200, BOARD]);
  await b.breathe();
  hide(b, true);
  await b.pass(20_000);
  hide(b, false);
  b.source().send("beat");
  await b.pass(50_000);
  assert.equal(b.sources.length, 1);
  assert.equal(b.source().closed, false);
});

test("one that starts hidden also stops, and one that lost the panel stops trying", async (context) => {
  const b = browser(context, () => {
    throw new TypeError("down");
  });
  document.hidden = true;
  const told = [];
  new Live({
    board: () => {},
    found: () => {},
    lost: (reason) => told.push(reason),
  }).start();
  await b.pass(61_000);
  const { length } = b.calls;
  await b.pass(600_000);
  assert.equal(b.calls.length, length);
  assert.equal(b.source().closed, true);
});

test("a read that fails while it rests is not told", async (context) => {
  let fail;
  let count = 0;
  const b = start(
    context,
    boardOr(() => {
      count += 1;
      return count === 1
        ? [200, BOARD]
        : new Promise((_resolve, reject) => (fail = reject));
    }),
  );
  await b.breathe();
  hide(b, true);
  await b.pass(59_000);
  void b.live.look();
  await b.pass(2000);
  fail(new TypeError("cut"));
  await b.pass(60_000);
  assert.ok(!b.told.includes("lost null"), b.told.join());
});

test("an action cut off is sent again for a minute at most", async (context) => {
  const b = browser(context, () => {
    throw new TypeError("down");
  });
  let answer;
  void act("/api/x").then((given) => (answer = given));
  await b.pass(120_000);
  assert.deepEqual(answer, { reached: false });
  const tries = b.asked("/api/x", "POST").map(({ at }) => at);
  assert.ok(tries.length > 5);
  assert.ok(tries.at(-1) - tries[0] <= 60_000);
});

test("an action is not sent again when the phone wakes up later", async (context) => {
  const b = browser(context, () => {
    throw new TypeError("down");
  });
  let answer;
  void act("/api/x").then((given) => (answer = given));
  await b.breathe();
  b.sleep(3_600_000);
  await b.pass(5000);
  assert.equal(b.asked("/api/x", "POST").length, 1);
  assert.deepEqual(answer, { reached: false });
});

test("an action that is answered is sent once", async (context) => {
  const b = browser(context, () => [409, { ok: false, message: "No." }]);
  const answer = await act("/api/x");
  assert.deepEqual([answer.status, b.calls.length], [409, 1]);
});
