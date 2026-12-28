// Tests of who the owner is, with what a false `tailscale` says.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { identityOf, Owner } from "../dist/tailscale.js";
import { mac } from "./fake-mac.mjs";
import { STATUS } from "./panel.mjs";

// NOTE: a busy computer may take seconds to start a program; one that hangs still fails.
const ROOM = { timeoutMs: 15_000, maxBytes: 16_000_000 };
const test = (name, run) => nodeTest(name, { timeout: 60_000 }, run);

const ANA = { tailnetHost: "mac-ana.tail1.ts.net", owner: "ana@example.com" };
const NOBODY = { tailnetHost: null, owner: null };
const self = (more) => ({ ...STATUS, Self: { ...STATUS.Self, ...more } });

for (const [name, data, expected] of [
  ["connected", STATUS, ANA],
  ["stopped", { ...STATUS, BackendState: "Stopped" }, null],
  ["tagged", self({ Tags: ["tag:server"] }), null],
  [
    "of the tagged devices",
    { ...STATUS, User: { 7: { LoginName: "tagged-devices" } } },
    null,
  ],
  ["of a user it does not say", self({ UserID: 9 }), null],
  ["of a user with a strange id", self({ UserID: "constructor" }), null],
  ["without a name", self({ DNSName: "" }), null],
  ["with a strange name", self({ DNSName: "a/b.ts.net." }), null],
  ["nothing", null, null],
]) {
  test(`identityOf one that is ${name}`, () => {
    assert.deepEqual(identityOf(data), expected);
  });
}

function setup(context) {
  const s = mac(context);
  const say = (body) =>
    s.script("tailscale", `echo x >> "${s.tmp}/n"; ${body}`);
  const answer = (data) => {
    writeFileSync(join(s.tmp, "t.json"), JSON.stringify(data));
    say(`cat "${s.tmp}/t.json"`);
  };
  let now = 1_000_000;
  let isThere = true;
  const find = (name) =>
    name === "tailscale" && isThere ? join(s.bin, name) : null;
  return {
    say,
    answer,
    setThere: (value) => (isThere = value),
    times: () =>
      existsSync(join(s.tmp, "n"))
        ? readFileSync(join(s.tmp, "n"), "utf8").length / 2
        : 0,
    wait: (ms) => (now += ms),
    owner: new Owner({ ...s.programs, find }, () => now, ROOM),
  };
}

const MINUTE = 60_000;

test("one that starts later is found, without asking all the time", async (context) => {
  const s = setup(context);
  s.say("exit 1");
  assert.deepEqual(await s.owner.current(), NOBODY);
  await s.owner.look();
  assert.deepEqual([s.owner.known(), s.times()], [NOBODY, 1]);

  s.answer(STATUS);
  await s.owner.look();
  assert.deepEqual([s.owner.known(), s.times()], [NOBODY, 1]);

  s.wait(10_000);
  await Promise.all([s.owner.look(), s.owner.look()]);
  assert.deepEqual([s.owner.known(), s.times()], [ANA, 2]);
});

test("a tailscale that is installed later is found", async (context) => {
  const s = setup(context);
  s.answer(STATUS);
  s.setThere(false);
  await s.owner.look();
  assert.deepEqual(s.owner.known(), NOBODY);

  s.setThere(true);
  s.wait(10_000);
  await s.owner.look();
  assert.deepEqual(s.owner.known(), ANA);
});

test("a tailscale missing at a renewal does not stop the next ones", async (context) => {
  const s = setup(context);
  s.answer(STATUS);
  await s.owner.look();
  s.setThere(false);
  s.wait(5 * MINUTE);
  assert.deepEqual(await s.owner.current(), ANA);

  s.setThere(true);
  s.answer({
    ...STATUS,
    Self: { ...STATUS.Self, UserID: 8 },
  });
  s.wait(10_000);
  assert.equal((await s.owner.current()).owner, "leo@example.com");
});

test("what is old is asked again before it is used", async (context) => {
  const s = setup(context);
  s.answer(STATUS);
  await s.owner.look();
  s.answer({ ...STATUS, BackendState: "NeedsLogin" });
  s.wait(5 * MINUTE - 1);
  assert.deepEqual([await s.owner.current(), s.times()], [ANA, 1]);

  s.wait(1);
  assert.deepEqual([await s.owner.current(), s.times()], [NOBODY, 2]);
});

test("without an answer the owner is kept, but not for more than an hour", async (context) => {
  const s = setup(context);
  s.answer(STATUS);
  await s.owner.look();
  s.say("echo no; exit 1");
  s.wait(59 * MINUTE);
  assert.deepEqual([await s.owner.current(), s.times()], [ANA, 2]);

  s.wait(MINUTE);
  assert.deepEqual(await s.owner.current(), NOBODY);
});
