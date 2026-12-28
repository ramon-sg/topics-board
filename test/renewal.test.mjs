// Tests of the page that finds a panel of another version: it loads itself again, once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Deeds } from "../dist/web/deeds.js";
import { Renewal } from "../dist/web/renewal.js";
import { browser, pageOf } from "./page-fakes.mjs";

const boardOf = (version) => ({
  version,
  readAt: "2027-01-10T12:00:00Z",
  repos: [],
  cards: [],
  problems: [],
  settings: { slots: 3, terminal: "auto" },
  slots: { used: 0, total: 3 },
});

function setup(context, { version = "2.0.0", answer = () => [200, {}] } = {}) {
  const b = browser(context, answer);
  const page = pageOf(boardOf(version));
  const deeds = new Deeds(page, () => {});
  const kept = new Map();
  const store = {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, value),
  };
  let reloads = 0;
  const tools = { store: () => store, reload: () => (reloads += 1) };
  const make = (own = "1.0.0", more = {}) =>
    new Renewal(own, page, deeds, { ...tools, ...more });
  return { ...b, page, deeds, make, times: () => reloads };
}

test("a page of another version loads itself again, once for each version", (context) => {
  const s = setup(context);
  s.make().look();
  assert.equal(s.times(), 1);

  // NOTE: the page that came back is still the old one: it does not try again.
  s.make().look();
  s.make().look();
  assert.equal(s.times(), 1);

  s.page.board = boardOf("3.0.0");
  s.make().look();
  assert.equal(s.times(), 2);
});

test("one of the same version, or that does not know it, stays", (context) => {
  const s = setup(context, { version: "1.0.0" });
  s.make().look();
  s.page.board = boardOf(undefined);
  s.make().look();
  s.page.board = null;
  s.make().look();
  assert.equal(s.times(), 0);
});

test("a browser that keeps nothing does not reload: it could go on forever", (context) => {
  const s = setup(context);
  const fails = () => {
    throw new Error("denied");
  };
  s.make("1.0.0", { store: fails }).look();
  const deaf = { getItem: () => null, setItem: () => {} };
  s.make("1.0.0", { store: () => deaf }).look();
  assert.equal(s.times(), 0);
});

test("it waits for the sheet, what is being done and the panel", async (context) => {
  let finish;
  const s = setup(context, {
    answer: () => new Promise((resolve) => (finish = resolve)),
  });
  const renewal = s.make();
  const waits = (name) => {
    renewal.look();
    assert.equal(s.times(), 0, name);
  };

  s.page.open({ kind: "settings", slots: 3 });
  waits("a sheet");
  s.deeds.slots(1);
  s.page.close();
  waits("a setting that is not sent yet");
  await s.pass(1000);
  waits("a setting without an answer");
  finish([200, { ok: true, message: "Guardado." }]);
  await s.breathe();

  s.page.busy.set("acme/widgets:list", "start");
  waits("an action");
  s.page.busy.clear();
  s.page.isRefreshing = true;
  waits("a refresh");
  s.page.isRefreshing = false;
  s.page.trouble = { reason: null };
  waits("a panel that does not answer");
  s.page.trouble = null;

  renewal.look();
  assert.equal(s.times(), 1);
});

test("the page that is published knows its version", () => {
  const read = (path) =>
    readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const { version } = JSON.parse(read("package.json"));
  assert.ok(read("bundle/web/app.js").includes(`"${version}"`));
});
