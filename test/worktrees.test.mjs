// Tests of `readCheckout`, with real git in temporary folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { programsOf } from "../dist/programs.js";
import { readCheckout } from "../dist/worktrees.js";

function sandbox(context) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "topics-board-wt-")));
  context.after(() => rmSync(tmp, { recursive: true, force: true }));
  const main = join(tmp, "widgets");
  mkdirSync(main);
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=Ana", "-c", "user.email=ana@example.com", ...args],
      { cwd: main, stdio: "ignore" },
    );
  git("init", "-b", "main");
  git("commit", "--allow-empty", "-m", "first");
  return { tmp, main, git, programs: programsOf(process.env) };
}

test("lists the worktrees apart from the main checkout", async (context) => {
  const s = sandbox(context);
  const [list, cart, loose, gone] = ["list", "cart", "loose", "gone"].map(
    (name) => join(s.tmp, `wt ${name}`),
  );
  s.git("worktree", "add", "-b", "feat/list", list);
  s.git("worktree", "add", "-b", "feat/cart", cart);
  s.git("worktree", "lock", "--reason", "en uso", cart);
  s.git("worktree", "add", "--detach", loose);
  s.git("worktree", "lock", loose);
  s.git("worktree", "add", "-b", "feat/gone", gone);
  rmSync(gone, { recursive: true });

  const read = await readCheckout(list, s.programs);

  assert.equal(read.path, s.main);
  const byPath = new Map(read.worktrees.map((one) => [one.path, one]));
  assert.equal(byPath.size, 3);
  assert.deepEqual(byPath.get(list), {
    path: list,
    branch: "feat/list",
    lock: null,
    pushedAt: null,
  });
  assert.equal(read.defaultBranch, null);
  assert.equal(byPath.get(cart).lock, "en uso");
  assert.deepEqual(byPath.get(loose), {
    path: loose,
    branch: null,
    lock: "",
    pushedAt: null,
  });
});

test("knows the default branch and when what is pushed was committed", async (context) => {
  const s = sandbox(context);
  const origin = join(s.tmp, "origin.git");
  const list = join(s.tmp, "list");
  s.git("init", "--bare", "-b", "main", origin);
  s.git("remote", "add", "origin", origin);
  s.git("push", "origin", "main");
  s.git("remote", "set-head", "origin", "main");
  s.git("worktree", "add", "-b", "feat/list", list);
  const at = async () =>
    (await readCheckout(s.main, s.programs)).worktrees[0].pushedAt;

  assert.equal(await at(), null);
  s.git("push", "origin", "feat/list");
  const pushed = await at();
  assert.ok(Math.abs(Date.now() - pushed) < 60_000);
  s.git("-C", list, "commit", "--allow-empty", "-m", "more");
  assert.equal(await at(), null);
  const { defaultBranch } = await readCheckout(s.main, s.programs);
  assert.equal(defaultBranch, "main");
});

test("a folder that is not a checkout gives null", async (context) => {
  const s = sandbox(context);

  assert.equal(await readCheckout(s.tmp, s.programs), null);
  assert.equal(await readCheckout(join(s.tmp, "none"), s.programs), null);
});
