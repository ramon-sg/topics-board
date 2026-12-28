// Tests of who the owner is, with what a false `tailscale` says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { identityOf, Owner } from "../dist/tailscale.js";
import { mac } from "./fake-mac.mjs";
import { STATUS } from "./panel.mjs";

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
  const find = (name) => (name === "tailscale" ? join(s.bin, name) : null);
  return {
    say,
    answer,
    times: () =>
      existsSync(join(s.tmp, "n"))
        ? readFileSync(join(s.tmp, "n"), "utf8").length / 2
        : 0,
    wait: (ms) => (now += ms),
    owner: new Owner({ ...s.programs, find }, () => now),
  };
}

test("one that starts later is found, without asking all the time", async (context) => {
  const s = setup(context);
  s.say("exit 1");
  assert.deepEqual(s.owner.known(), NOBODY);
  await s.owner.look();
  assert.deepEqual(s.owner.known(), NOBODY);

  s.answer(STATUS);
  await s.owner.look();
  assert.deepEqual([s.owner.known(), s.times()], [NOBODY, 1]);

  s.wait(10_000);
  await Promise.all([s.owner.look(), s.owner.look()]);
  assert.deepEqual([s.owner.known(), s.times()], [ANA, 2]);
});

test("what is known is renewed: a failure keeps it, another answer does not", async (context) => {
  const s = setup(context);
  s.answer(STATUS);
  await s.owner.look();

  s.say("echo no; exit 1");
  s.wait(300_000);
  s.owner.known();
  await s.owner.look();
  assert.deepEqual([s.owner.known(), s.times()], [ANA, 2]);

  s.answer({ ...STATUS, BackendState: "NeedsLogin" });
  s.wait(300_000);
  s.owner.known();
  await s.owner.look();
  assert.deepEqual(s.owner.known(), NOBODY);
});
