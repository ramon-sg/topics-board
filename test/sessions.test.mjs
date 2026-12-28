// Tests of `readSessions`, in a temporary folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readLive, readSessions, sessionsFolder } from "../dist/sessions.js";

function sandbox(context) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "topics-board-ses-")));
  context.after(() => rmSync(tmp, { recursive: true, force: true }));
  const folder = join(tmp, "sessions");
  mkdirSync(folder);
  return {
    tmp,
    folder,
    write: (name, data) =>
      writeFileSync(
        join(folder, name),
        typeof data === "string" ? data : JSON.stringify(data),
      ),
  };
}

// As Claude Code writes when its process started.
const startOf = (pid) =>
  execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
    env: { PATH: "/usr/bin:/bin", TZ: "UTC", LC_ALL: "C" },
    encoding: "utf8",
  }).trim();

const live = (more = {}) => ({
  pid: process.pid,
  procStart: startOf(process.pid),
  cwd: "/work/widgets",
  name: "list",
  startedAt: 5,
  status: "idle",
  ...more,
});

test("gives what the board uses of each live session", (context) => {
  const s = sandbox(context);
  s.write(
    "1.json",
    live({
      status: "waiting",
      waitingFor: "permission",
      bridgeSessionId: "session_01Abc",
      extra: 1,
    }),
  );

  assert.deepEqual(readSessions(s.folder), [
    {
      pid: process.pid,
      cwd: "/work/widgets",
      name: "list",
      remoteId: "session_01Abc",
      status: "waiting",
      waiting: true,
      startedAt: 5,
    },
  ]);
});

test("a session whose process is gone does not count", (context) => {
  const s = sandbox(context);
  const { pid } = spawnSync(process.execPath, ["--version"]);
  s.write("dead.json", live({ pid }));

  assert.deepEqual(readSessions(s.folder), []);
});

test("a pid that now is of another process does not count", (context) => {
  const s = sandbox(context);
  s.write("reused.json", live({ procStart: "Tue Jan  5 10:00:00 2021" }));
  s.write("system.json", live({ pid: 1, procStart: startOf(1) }));

  assert.deepEqual(readSessions(s.folder), []);
});

test("without a start it can read, a process of the user counts", (context) => {
  const s = sandbox(context);
  s.write("1.json", live({ procStart: undefined, startedAt: 1 }));
  s.write("2.json", live({ procStart: "12345", startedAt: 2 }));
  s.write(
    "3.json",
    live({ procStart: "Foo Bar 99 99:99:99 2026", startedAt: 3 }),
  );
  s.write("4.json", live({ pid: 1, procStart: undefined, startedAt: 4 }));

  assert.deepEqual(
    readSessions(s.folder).map(({ startedAt }) => startedAt),
    [1, 2, 3],
  );
});

test("a start written in another time zone is the same one", (context) => {
  const s = sandbox(context);
  const minute = 60_000;
  const start = Date.parse(`${startOf(process.pid)} UTC`);
  const shifted = (minutes) => {
    const [, day, month, year, time] = /^\w+, (\d+) (\w+) (\d+) (\S+)/.exec(
      new Date(start + minutes * minute).toUTCString(),
    );
    return `Mon ${month} ${Number(day)} ${time} ${year}`;
  };
  const same = [0, 60, -300, 345, 840, -840];
  const other = [7, 855, -855, 24 * 60];
  for (const [index, minutes] of [...same, ...other].entries()) {
    s.write(
      `${index}.json`,
      live({ procStart: shifted(minutes), startedAt: minutes }),
    );
  }

  assert.deepEqual(
    readSessions(s.folder)
      .map(({ startedAt }) => startedAt)
      .sort(),
    [...same].sort(),
  );
});

test("when ps fails, a process of the user counts and no other", (context) => {
  const s = sandbox(context);
  const { pid } = spawnSync(process.execPath, ["--version"]);
  const start = "Tue Jan  5 10:00:00 2021";
  s.write("mine.json", live({ procStart: start }));
  s.write("system.json", live({ pid: 1 }));
  s.write("dead.json", live({ pid }));
  const line = `${process.pid} ${start}`;
  const ps = join(s.tmp, "ps");

  for (const script of [
    "exit 0",
    "exit 1",
    "echo nonsense",
    `echo "${line}"; exit 1`,
    `echo "${line}"; kill -9 $$`,
  ]) {
    writeFileSync(ps, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    assert.equal(readSessions(s.folder, ps).length, 1, script);
  }
  assert.equal(readSessions(s.folder, join(s.tmp, "none")).length, 1);

  // NOTE: one that works and does not list it says it is gone.
  writeFileSync(ps, `#!/bin/sh\necho "1 ${start}"\n`);
  assert.equal(readSessions(s.folder, ps).length, 0);
});

test("skips a half written file and whatever it does not expect", (context) => {
  const s = sandbox(context);
  s.write("half.json", '{"pid": 1, "cw');
  s.write("list.json", []);
  s.write("text.json", live({ pid: "1" }));
  s.write("zero.json", live({ pid: 0 }));
  s.write("relative.json", live({ cwd: "work" }));
  s.write("undated.json", live({ startedAt: null }));
  s.write("notes.txt", live());
  mkdirSync(join(s.folder, "folder.json"));
  s.write("good.json", live({ bridgeSessionId: "../x", name: 3, status: 1 }));

  assert.deepEqual(readSessions(s.folder), [
    {
      pid: process.pid,
      cwd: "/work/widgets",
      name: "",
      remoteId: null,
      status: null,
      waiting: false,
      startedAt: 5,
    },
  ]);
});

test("one whose file cannot be read is still told as live", (context) => {
  const s = sandbox(context);
  const { pid } = spawnSync(process.execPath, ["--version"]);
  s.write(`${process.pid}.json`, '{"pid": 1, "cw');
  s.write(`${pid}.json`, '{"pid": 1, "cw');
  s.write("notes.json", "{");
  s.write("busy.json", live({ status: "busy", startedAt: null }));

  assert.deepEqual(readSessions(s.folder), []);
  assert.deepEqual(
    readLive(s.folder).sort((a, b) => (a.cwd ?? "").localeCompare(b.cwd ?? "")),
    [
      { pid: process.pid, cwd: null, status: null },
      { pid: process.pid, cwd: "/work/widgets", status: "busy" },
    ],
  );
});

test("a folder that is there and cannot be read is not one without sessions", (context) => {
  const s = sandbox(context);
  s.write("file", "");

  assert.throws(() => readLive(join(s.folder, "file")));
  assert.deepEqual(readLive(join(s.tmp, "none")), []);
});

test("a missing folder has no sessions", (context) => {
  assert.deepEqual(readSessions(join(sandbox(context).tmp, "none")), []);
});

test("a folder reached through a link is told by its real path", (context) => {
  const s = sandbox(context);
  mkdirSync(join(s.tmp, "real"));
  symlinkSync(join(s.tmp, "real"), join(s.tmp, "link"));
  s.write("1.json", live({ cwd: join(s.tmp, "link") }));

  assert.equal(readSessions(s.folder)[0].cwd, join(s.tmp, "real"));
});

test("the folder is under CLAUDE_CONFIG_DIR or the home", () => {
  assert.equal(
    sessionsFolder({ HOME: "/home/ana" }),
    "/home/ana/.claude/sessions",
  );
  assert.equal(
    sessionsFolder({ HOME: "/home/ana", CLAUDE_CONFIG_DIR: "/etc/claude" }),
    "/etc/claude/sessions",
  );
});
