// Tests of `readSessions`, in a temporary folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSessions, sessionsFolder } from "../dist/sessions.js";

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
      cwd: "/work/widgets",
      name: "list",
      remoteId: "session_01Abc",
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

test("without a start it knows, only a process of claude counts", (context) => {
  const s = sandbox(context);
  const sleep = ["/bin/sleep", "/usr/bin/sleep"].find((file) =>
    existsSync(file),
  );
  symlinkSync(sleep, join(s.tmp, "claude"));
  const claude = spawn(join(s.tmp, "claude"), ["30"], { stdio: "ignore" });
  context.after(() => claude.kill());
  const { pid } = claude;
  s.write("1.json", live({ pid, procStart: undefined, startedAt: 1 }));
  s.write("2.json", live({ pid, procStart: "12345", startedAt: 2 }));
  s.write("3.json", live({ procStart: undefined, startedAt: 3 }));
  s.write("4.json", live({ pid: 1, procStart: undefined, startedAt: 4 }));

  assert.deepEqual(
    readSessions(s.folder).map(({ startedAt }) => startedAt),
    [1, 2],
  );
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
      cwd: "/work/widgets",
      name: "",
      remoteId: null,
      waiting: false,
      startedAt: 5,
    },
  ]);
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
