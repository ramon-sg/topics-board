// Tests of what a panel that opens again shows before it reads GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { keptRepos } from "../dist/kept-repos.js";
import { Reader } from "../dist/reader.js";
import { config, input, mac, topic } from "./fake-mac.mjs";

const REPO = "acme/widgets";
const PATH = "/w/widgets";
const DAY = 86_400_000;

const dataOf = (...ids) => input(ids.map((id) => topic(id))).repos[0];

/** A reader whose repo answers when the test says so. */
function reader(keeper, more = {}) {
  const answers = [];
  const settings = config({
    repos: { [REPO]: { path: PATH, permissions: "auto" } },
    names: [REPO],
    ...more,
  });
  const made = new Reader(
    {
      config: () => settings,
      repo: () => new Promise((done) => answers.push(done)),
      checkouts: async () => ({}),
      sessions: () => [],
      workspaces: async () => ({ answered: true, workspaces: [] }),
      home: "/home/ana",
      link: () => null,
      version: "1.0.0",
    },
    { waitMs: 5000, reuseMs: 0 },
    undefined,
    keeper,
  );
  return { made, answers };
}

const idsOf = (state) => state.cards.map(({ id }) => id);

test("it shows at once what was read before, and then what is new", async (context) => {
  const { tmp } = mac(context);
  const env = { HOME: tmp };
  const keeper = keptRepos(env, 4790, "1.0.0");
  const first = reader(keeper);
  const read = first.made.current();
  while (first.answers.length === 0) await sleep(5);
  first.answers[0](dataOf("list"));
  assert.deepEqual(idsOf(await read), ["list"]);

  const { made, answers } = reader(keptRepos(env, 4790, "1.0.0"));
  const start = Date.now();
  const kept = await made.current();
  assert.ok(Date.now() - start < 2000);
  assert.deepEqual([idsOf(kept), kept.refreshing], [["list"], true]);
  assert.notEqual(kept.repos[0].readAt, null);

  const changed = new Promise((done) => {
    made.onChange = (state) => {
      if (!state.refreshing) done(state);
    };
  });
  answers[0](dataOf("list", "cart"));
  assert.deepEqual(idsOf(await changed).sort(), ["cart", "list"]);
});

test("an action does not trust what was kept of another repo", async (context) => {
  const { tmp } = mac(context);
  const env = { HOME: tmp };
  const keeper = keptRepos(env, 4790, "1.0.0");
  const data = { ...dataOf("list"), repo: "acme/shop" };
  keeper.write(
    new Map([["acme/shop", { path: "/w/shop", at: Date.now(), data }]]),
  );
  const repos = {
    [REPO]: { path: PATH, permissions: "auto" },
    "acme/shop": { path: "/w/shop", permissions: "auto" },
  };
  const { made, answers } = reader(keeper, {
    repos,
    names: Object.keys(repos),
  });
  let isDone = false;
  const fresh = made.fresh(REPO).then(() => (isDone = true));
  while (answers.length < 2) await sleep(5);
  answers[1](dataOf("list"));
  await sleep(50);
  assert.equal(isDone, false);
  answers[0](data);
  await fresh;
});

test("what is of another checkout, another version, or too old is not shown", async (context) => {
  const { tmp } = mac(context);
  const env = { HOME: tmp };
  const data = dataOf("list");
  const write = (path, at) =>
    keptRepos(env, 4790, "1.0.0").write(new Map([[REPO, { path, at, data }]]));

  write("/w/other", Date.now());
  const { made } = reader(keptRepos(env, 4790, "1.0.0"));
  void made.current();
  await sleep(100);
  assert.equal(made.last(), null);

  write(PATH, Date.now());
  assert.equal(keptRepos(env, 4790, "1.0.0").read().size, 1);
  assert.equal(keptRepos(env, 4790, "1.0.1").read().size, 0);
  assert.equal(keptRepos(env, 4791, "1.0.0").read().size, 0);
  for (const at of [Date.now() - 31 * DAY, Date.now() + DAY]) {
    write(PATH, at);
    assert.equal(keptRepos(env, 4790, "1.0.0").read().size, 0);
  }

  const file = join(tmp, ".cache", "topics-board/repos/4790.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(readFileSync(file, "utf8").includes(REPO));
  writeFileSync(file, "{");
  assert.equal(keptRepos(env, 4790, "1.0.0").read().size, 0);
});
