// Tests of `Turns`: never two at once, and a fresh one starts after it is asked for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Turns } from "../dist/turns.js";

function setup() {
  const ends = [];
  let running = 0;
  const turns = new Turns(async () => {
    running += 1;
    assert.equal(running, 1);
    const mine = ends.length;
    try {
      await new Promise((resolve, reject) => ends.push({ resolve, reject }));
    } finally {
      running -= 1;
    }
    return mine;
  });
  return { turns, ends };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("who asks meanwhile shares it; who needs a fresh one shares the next", async () => {
  const { turns, ends } = setup();
  const shared = [turns.shared(), turns.shared()];
  const fresh = [turns.fresh(), turns.fresh()];
  await tick();
  assert.equal(ends.length, 1);
  ends[0].resolve();
  assert.deepEqual(await Promise.all(shared), [0, 0]);
  await tick();
  assert.equal(ends.length, 2);
  const later = turns.fresh();
  ends[1].resolve();
  assert.deepEqual(await Promise.all(fresh), [1, 1]);
  await tick();
  ends[2].resolve();
  assert.equal(await later, 2);
  assert.equal(turns.isRunning, false);
});

test("one that fails does not stop the next", async () => {
  const { turns, ends } = setup();
  const first = turns.shared();
  const next = turns.fresh();
  await tick();
  ends[0].reject(new Error("no"));
  await assert.rejects(first, /no/);
  await tick();
  ends[1].resolve();
  assert.equal(await next, 1);
});
