// Tests of the order in which processes are looked at and signalled. Nothing is run or
// signalled: the processes are only a list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { endAll, runningIn } from "../dist/worktree-processes.js";
import { sandbox } from "./fake-flow.mjs";

const WAITS = { exitMs: 20, pollMs: 5 };

/** Some processes that change when they are looked at for the nth time. */
function fake(context, { turn = 0, change = () => {}, ends = true } = {}) {
  const s = sandbox(context);
  const folder = join(s.tmp, "wt");
  const sessionsFolder = join(s.tmp, "sessions");
  for (const one of [folder, sessionsFolder]) mkdirSync(one);
  const one = (pid, command) => ({ pid, command, cwd: folder });
  const there = new Map([
    [70_001, one(70_001, "node one.js")],
    [70_002, one(70_002, "node two.js")],
  ]);
  const signals = [];
  let looks = 0;
  const processes = {
    list: async () => {
      looks += 1;
      if (looks === turn) change(there, folder);
      return [...there.values()].map(({ pid, cwd }) => ({
        pid,
        ppid: 1,
        uid: process.getuid(),
        cwd,
        program: "node",
      }));
    },
    commandOf: async (pid) => there.get(pid)?.command ?? null,
    executablesOf: async (pids) =>
      new Map(pids.map((pid) => [pid, ["/usr/local/bin/node"]])),
  };
  const tools = {
    programs: s.programs,
    processes,
    sessionsFolder,
    times: WAITS,
    signal: (pid, name) => {
      signals.push([pid, name, there.get(pid)?.command]);
      if (ends || name === "SIGKILL") there.delete(pid);
    },
  };
  const list = async () => (await runningIn(folder, tools)).pids;

  return {
    sessionsFolder,
    folder,
    signals,
    looks: () => looks,
    end: () => endAll(list, folder, tools),
  };
}

for (const ends of [true, false]) {
  const when = ends ? "asked" : "insisted";
  test(`a pid that is now something else gets no signal, when ${when}`, async (context) => {
    const whole = fake(context, { ends });
    assert.equal(await whole.end(), "ended");
    const total = whole.looks();
    assert.equal(whole.signals.length, ends ? 2 : 4);

    // NOTE: whichever the look in which it changes, no signal goes to the new one.
    for (let turn = 2; turn <= total; turn += 1) {
      const change = (there, cwd) => {
        const pid = 70_002;
        if (there.has(pid)) there.set(pid, { pid, cwd, command: "vim x.md" });
      };
      const s = fake(context, { ends, turn, change });
      await s.end();
      assert.deepEqual(
        s.signals.filter(([, , command]) => command === "vim x.md"),
        [],
        `look ${turn}`,
      );
    }
  });
}

test("one that comes up between two looks gets no signal", async (context) => {
  for (const turn of [2, 3]) {
    const s = fake(context, {
      turn,
      change: (there, cwd) =>
        there.set(70_003, { pid: 70_003, cwd, command: "node three.js" }),
    });

    assert.equal(await s.end(), "left");
    assert.ok(s.signals.every(([pid]) => pid !== 70_003));
  }
});

test("a session that gets busy in the last look stops the signals", async (context) => {
  const s = fake(context, {
    turn: 3,
    change: () =>
      writeFileSync(
        join(s.sessionsFolder, "1.json"),
        JSON.stringify({
          pid: process.pid,
          cwd: s.folder,
          status: "busy",
          startedAt: 1,
        }),
      ),
  });

  assert.equal(await s.end(), "working");
  assert.deepEqual(s.signals, []);
});
