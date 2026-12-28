// Tests of the list of processes, with the real `lsof` and `ps`: it only reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { systemProcesses } from "../dist/system-processes.js";
import { programsOf } from "../dist/programs.js";
import { sandbox } from "./fake-flow.mjs";

const lsof = programsOf(process.env).find("lsof") ?? "/usr/sbin/lsof";

/** For what reads the real processes. */
const withLsof = {
  skip: existsSync(lsof) ? false : "this computer has no lsof",
};

test(
  "gives the folder and the parent of each process",
  withLsof,
  async (context) => {
    const s = sandbox(context);
    const folder = join(s.tmp, "ñandú b\\c it's");
    mkdirSync(folder);
    const child = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      {
        cwd: folder,
        stdio: "ignore",
      },
    );
    context.after(() => child.kill("SIGKILL"));
    await once(child, "spawn");
    const programs = { ...s.programs, find: () => lsof };

    const all = await systemProcesses(programs).list();

    const found = all.find(({ pid }) => pid === child.pid);
    assert.equal(found.cwd, folder);
    assert.equal(found.ppid, process.pid);
    assert.equal(found.uid, process.getuid());
    assert.ok(all.some(({ pid }) => pid === 1));
    assert.match(
      await systemProcesses(programs).commandOf(child.pid),
      /setInterval/,
    );
  },
);

test(
  "gives the real program of one started by a link",
  withLsof,
  async (context) => {
    const s = sandbox(context);
    const link = join(s.tmp, "other name");
    symlinkSync(realpathSync(process.execPath), link);
    const child = spawn(link, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });
    context.after(() => child.kill("SIGKILL"));
    await once(child, "spawn");
    const programs = { ...s.programs, find: () => lsof };
    const { executablesOf } = systemProcesses(programs);
    const gone = 99_999_999;

    const found = await executablesOf([child.pid, gone]);

    assert.ok(found.get(child.pid).includes(realpathSync(process.execPath)));
    assert.equal(found.has(gone), false);
    assert.equal((await executablesOf([])).size, 0);
    const none = systemProcesses({ ...programs, find: () => "/nonexistent" });
    assert.equal((await none.executablesOf([child.pid])).size, 0);
  },
);

test(
  "one that ended and nobody collected is not there",
  withLsof,
  async (context) => {
    const s = sandbox(context);
    const parent = spawn("/bin/sh", ["-c", "true & echo $!; exec sleep 30"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    context.after(() => parent.kill("SIGKILL"));
    const [said] = await once(parent.stdout, "data");
    await new Promise((resolve) => setTimeout(resolve, 300));

    const all = await systemProcesses({
      ...s.programs,
      find: () => lsof,
    }).list();

    assert.ok(all.some(({ pid }) => pid === parent.pid));
    assert.ok(all.every(({ pid }) => pid !== Number(String(said))));
  },
);

test("a list without this process is not believed", async (context) => {
  const s = sandbox(context);
  const file = join(s.bin, "lsof");
  const list = () =>
    systemProcesses({ ...s.programs, find: () => file }).list();

  for (const script of ["exit 1", "exit 0", "printf 'p1\\nfcwd\\nn/\\n'"]) {
    writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    await assert.rejects(list(), script);
  }
});
