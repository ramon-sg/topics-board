// Tests of `run`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { run } from "../dist/run.js";

test("a program that cannot start is told, never thrown", async () => {
  const options = {
    cwd: "/",
    env: { PATH: "/usr/bin:/bin" },
    timeoutMs: 5000,
    maxBytes: 1000,
  };

  // NOTE: with a null character `spawn` throws at once; without the file, later.
  for (const [file, args] of [
    ["/bin/echo", ["a\0b"]],
    ["/nowhere/program", []],
  ]) {
    const ran = await run(file, args, options);
    assert.equal(ran.code, null);
    assert.equal(ran.stopped, null);
    assert.notEqual(ran.stderr, "");
  }
});
