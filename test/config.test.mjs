// Tests of `board.json`, always with HOME and XDG_CONFIG_HOME in a temporary folder.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  boardFile,
  readConfig,
  repoKey,
  updateConfig,
} from "../dist/config.js";

const CONFIG = new URL("../dist/config.js", import.meta.url).href;

const DEFAULTS = {
  slots: 10,
  port: 4790,
  terminal: "auto",
  tailscale: false,
  startAtLogin: false,
  repos: {},
  repoProblems: {},
  names: [],
  current: null,
};

function sandbox(context) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "topics-board-config-")));
  context.after(() => rmSync(tmp, { recursive: true, force: true }));
  const home = join(tmp, "home");
  mkdirSync(home);
  const env = { HOME: home, XDG_CONFIG_HOME: join(tmp, "xdg") };
  const file = join(tmp, "xdg", "agent-kitchen", "board.json");
  const lock = `${file}.lock`;
  return {
    tmp,
    home,
    env,
    file,
    lock,
    write(value, path = file) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(
        path,
        typeof value === "string" ? value : JSON.stringify(value),
      );
    },
    read: (path = file) => JSON.parse(readFileSync(path, "utf8")),
    hold(pid) {
      mkdirSync(lock, { recursive: true });
      if (pid !== null) writeFileSync(join(lock, "pid"), `${pid}\n`);
    },
    // `updateConfig` in a process of its own.
    update(change) {
      const code = `import { updateConfig } from ${JSON.stringify(CONFIG)};
        updateConfig(process.env, ${JSON.stringify(change)});`;
      const child = spawn(
        process.execPath,
        ["--input-type=module", "-e", code],
        { env: { ...env } },
      );
      let err = "";
      child.stderr.setEncoding("utf8").on("data", (chunk) => (err += chunk));
      return new Promise((resolve) => {
        child.on("close", (status) => resolve({ status, err }));
      });
    },
  };
}

const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid;

describe("boardFile", () => {
  test("is under XDG_CONFIG_HOME", () => {
    assert.equal(
      boardFile({ HOME: "/home/ana", XDG_CONFIG_HOME: "/x" }),
      "/x/agent-kitchen/board.json",
    );
  });

  for (const xdg of [undefined, "", "relative"]) {
    test(`is under ~/.config with XDG_CONFIG_HOME ${JSON.stringify(xdg)}`, () => {
      assert.equal(
        boardFile({ HOME: "/home/ana", XDG_CONFIG_HOME: xdg }),
        "/home/ana/.config/agent-kitchen/board.json",
      );
    });
  }
});

describe("readConfig", () => {
  test("without a file gives the defaults and creates nothing", (context) => {
    const s = sandbox(context);

    assert.deepEqual(readConfig(s.env), DEFAULTS);
    assert.equal(existsSync(join(s.tmp, "xdg")), false);
  });

  test("gives what is written, with ~ opened and permissions auto", (context) => {
    const s = sandbox(context);
    s.write({
      slots: 20,
      port: 1024,
      terminal: "cmux",
      tailscale: true,
      startAtLogin: true,
      repos: {
        "acme/widgets": { path: "~/widgets" },
        "acme/gadgets": { path: "/srv/gadgets", permissions: "free" },
        "acme/home": { path: "~" },
      },
    });
    const text = readFileSync(s.file, "utf8");

    assert.deepEqual(readConfig(s.env), {
      slots: 20,
      port: 1024,
      terminal: "cmux",
      tailscale: true,
      startAtLogin: true,
      repos: {
        "acme/widgets": {
          path: join(s.home, "widgets"),
          permissions: "auto",
        },
        "acme/gadgets": { path: "/srv/gadgets", permissions: "free" },
        "acme/home": { path: s.home, permissions: "auto" },
      },
      repoProblems: {},
      names: ["acme/widgets", "acme/gadgets", "acme/home"],
      current: null,
    });
    assert.equal(readFileSync(s.file, "utf8"), text);
  });

  for (const [field, value] of [
    ["slots", 0],
    ["slots", 21],
    ["slots", "x"],
    ["slots", 1.5],
    ["slots", null],
    ["port", 1023],
    ["port", 65536],
    ["port", "4790"],
    ["terminal", "iterm"],
    ["tailscale", "true"],
    ["startAtLogin", 1],
    ["repos", []],
    ["repos", null],
  ]) {
    test(`${field} ${JSON.stringify(value)} is an error naming it`, (context) => {
      const s = sandbox(context);
      s.write({ [field]: value });

      assert.throws(
        () => readConfig(s.env),
        (error) =>
          error.message.includes(`«${field}»`) &&
          error.message.includes(s.file),
      );
    });
  }

  for (const [field, entry] of [
    ["repos.acme/widgets", "~/x"],
    ["repos.acme/widgets.path", {}],
    ["repos.acme/widgets.path", { path: "relative" }],
    ["repos.acme/widgets.path", { path: "~other/x" }],
    ["repos.acme/widgets.permissions", { path: "/x", permissions: "all" }],
  ]) {
    test(`a repo ${JSON.stringify(entry)} is a problem naming ${field}, and the rest is read`, (context) => {
      const s = sandbox(context);
      s.write({
        slots: 3,
        repos: { "acme/widgets": entry, "acme/gadgets": { path: "/x" } },
      });

      const config = readConfig(s.env);

      assert.equal(config.slots, 3);
      assert.deepEqual(config.repos, {
        "acme/gadgets": { path: "/x", permissions: "auto" },
      });
      assert.deepEqual(Object.keys(config.repoProblems), ["acme/widgets"]);
      assert.ok(config.repoProblems["acme/widgets"].includes(`«${field}»`));
      assert.ok(config.repoProblems["acme/widgets"].includes(s.file));
    });
  }

  for (const text of ["{ broken", "[1]", "null"]) {
    test(`a file with ${text} is an error naming the file`, (context) => {
      const s = sandbox(context);
      s.write(text);

      assert.throws(
        () => readConfig(s.env),
        (error) => error.message.includes(s.file),
      );
    });
  }

  test("a file that cannot be read is an error, not the defaults", (context) => {
    const s = sandbox(context);
    mkdirSync(s.file, { recursive: true });

    assert.throws(
      () => readConfig(s.env),
      (error) => error.message.includes(s.file),
    );
  });

  test("of two keys that differ only in case, the first one counts", (context) => {
    const s = sandbox(context);
    s.write({
      repos: {
        "Acme/Widgets": { path: "/one" },
        "acme/widgets": { path: "/two" },
      },
    });

    const { repos } = readConfig(s.env);

    assert.deepEqual(Object.keys(repos), ["Acme/Widgets"]);
    assert.equal(repoKey(repos, "ACME/WIDGETS"), "Acme/Widgets");
    assert.equal(repoKey(repos, "acme/other"), undefined);
  });

  test("a bad first key is not replaced by a later one that differs in case", (context) => {
    const s = sandbox(context);
    s.write({
      repos: { "Acme/Widgets": {}, "acme/widgets": { path: "/two" } },
    });

    const config = readConfig(s.env);

    assert.deepEqual(config.repos, {});
    assert.deepEqual(Object.keys(config.repoProblems), ["Acme/Widgets"]);
  });
});

describe("updateConfig", () => {
  test("keeps unknown keys, the repos as written and the permissions", async (context) => {
    const s = sandbox(context);
    const before = {
      theme: "dark",
      slots: 2,
      repos: {
        "acme/widgets": { path: "~/widgets", color: "red" },
        "Acme/Widgets": { path: "~/other" },
      },
    };
    s.write(before);
    chmodSync(s.file, 0o640);

    const config = await updateConfig(s.env, { slots: 4 });

    assert.equal(config.slots, 4);
    assert.equal(config.repos["acme/widgets"].path, join(s.home, "widgets"));
    assert.deepEqual(s.read(), { ...before, slots: 4 });
    assert.equal(statSync(s.file).mode & 0o777, 0o640);
    assert.deepEqual(readdirSync(dirname(s.file)), ["board.json"]);
  });

  test("a new file and its folder are only the user's", async (context) => {
    const s = sandbox(context);

    await updateConfig(s.env, { tailscale: true });

    assert.deepEqual(s.read(), { tailscale: true });
    assert.equal(statSync(s.file).mode & 0o777, 0o600);
    assert.equal(statSync(dirname(s.file)).mode & 0o777, 0o700);
  });

  for (const exists of [true, false]) {
    test(`a symlink to a file that ${exists ? "exists" : "is not there"} is written through`, async (context) => {
      const s = sandbox(context);
      const target = join(s.tmp, "dotfiles", "board.json");
      mkdirSync(dirname(target), { recursive: true });
      if (exists) s.write({ theme: "dark" }, target);
      mkdirSync(dirname(s.file), { recursive: true });
      symlinkSync(join("..", "..", "dotfiles", "board.json"), s.file);

      await updateConfig(s.env, { slots: 4 });

      assert.equal(lstatSync(s.file).isSymbolicLink(), true);
      assert.equal(s.read(target).slots, 4);
      assert.equal(s.read(target).theme, exists ? "dark" : undefined);
    });
  }

  test("ignores repos, unknown keys and undefined in the change", async (context) => {
    const s = sandbox(context);
    s.write({ slots: 3, repos: { "acme/widgets": { path: "/x" } } });

    await updateConfig(s.env, {
      repos: {},
      other: 1,
      slots: undefined,
      port: 5000,
    });

    assert.deepEqual(s.read(), {
      slots: 3,
      repos: { "acme/widgets": { path: "/x" } },
      port: 5000,
    });
  });

  test("an invalid value is refused naming the field, and writes nothing", async (context) => {
    const s = sandbox(context);
    s.write('{"slots":3}');

    await assert.rejects(updateConfig(s.env, { slots: 21 }), /«slots»/);
    assert.equal(readFileSync(s.file, "utf8"), '{"slots":3}');
    assert.equal(existsSync(s.lock), false);
  });

  test("a folder that cannot be written is told without the words of the system", async (context) => {
    const s = sandbox(context);
    s.write({ slots: 3 });
    const folder = dirname(s.file);
    chmodSync(folder, 0o500);
    const { message } = await updateConfig(s.env, { slots: 4 }).then(
      () => assert.fail("it was written"),
      (error) => error,
    );
    // NOTE: here and not after, or the folder could not be deleted.
    chmodSync(folder, 0o700);
    assert.match(message, /no hay permiso/);
    assert.doesNotMatch(message, /EACCES|denied/);
  });

  test("links that lead to each other are told in words", async (context) => {
    const s = sandbox(context);
    mkdirSync(dirname(s.file), { recursive: true });
    symlinkSync(s.file, `${s.file}.other`);
    symlinkSync(`${s.file}.other`, s.file);

    await assert.rejects(updateConfig(s.env, { slots: 4 }), /enlaces/);
  });

  test("a broken file is left alone", async (context) => {
    const s = sandbox(context);
    s.write("{ broken");

    await assert.rejects(updateConfig(s.env, { slots: 4 }));
    assert.equal(readFileSync(s.file, "utf8"), "{ broken");
    assert.equal(existsSync(s.lock), false);
  });

  test("with the lock of a live process, waits and then fails without writing", async (context) => {
    const s = sandbox(context);
    s.write('{"slots":3}');
    s.hold(process.pid);
    const start = Date.now();

    await assert.rejects(updateConfig(s.env, { slots: 4 }), (error) =>
      error.message.includes(s.lock),
    );
    assert.ok(Date.now() - start >= 2500, "it did not wait");
    assert.equal(readFileSync(s.file, "utf8"), '{"slots":3}');
    assert.equal(existsSync(s.lock), true);
  });

  test("waits without blocking the process", async (context) => {
    const s = sandbox(context);
    s.hold(process.pid);
    let released = false;
    setTimeout(() => {
      rmSync(s.lock, { recursive: true });
      released = true;
    }, 200);

    const config = await updateConfig(s.env, { slots: 4 });

    assert.equal(released, true);
    assert.equal(config.slots, 4);
  });

  test("calls of this process at once all end up in the file", async (context) => {
    const s = sandbox(context);

    await Promise.all([
      updateConfig(s.env, { slots: 4 }),
      updateConfig(s.env, { port: 5000 }),
    ]);

    assert.deepEqual(s.read(), { slots: 4, port: 5000 });
  });

  test("a bad repo does not stop a change, and stays as written", async (context) => {
    const s = sandbox(context);
    const repos = { "acme/widgets": { path: "relative" } };
    s.write({ repos });

    const config = await updateConfig(s.env, { slots: 4 });

    assert.ok(config.repoProblems["acme/widgets"]);
    assert.deepEqual(s.read(), { repos, slots: 4 });
  });

  test("writes once a held lock is released", async (context) => {
    const s = sandbox(context);
    s.hold(process.pid);
    let ended = false;
    const run = s.update({ slots: 4 }).finally(() => (ended = true));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.equal(ended, false);
    assert.equal(existsSync(s.file), false);
    rmSync(s.lock, { recursive: true });

    const result = await run;

    assert.equal(result.status, 0, result.err);
    assert.equal(s.read().slots, 4);
  });

  test("takes over the lock of a dead process", async (context) => {
    const s = sandbox(context);
    s.hold(deadPid());

    await updateConfig(s.env, { slots: 4 });

    assert.equal(s.read().slots, 4);
    assert.deepEqual(readdirSync(dirname(s.file)), ["board.json"]);
  });

  test("takes over an old lock without a pid", async (context) => {
    const s = sandbox(context);
    s.hold(null);
    const old = new Date(Date.now() - 60_000);
    utimesSync(s.lock, old, old);

    await updateConfig(s.env, { slots: 4 });

    assert.equal(s.read().slots, 4);
    assert.equal(existsSync(s.lock), false);
  });

  test("a recent lock without a pid counts as held", async (context) => {
    const s = sandbox(context);
    s.hold(null);

    await assert.rejects(updateConfig(s.env, { slots: 4 }));
    assert.equal(existsSync(s.file), false);
  });

  test("changes made at once all end up in the file", async (context) => {
    const s = sandbox(context);
    const changes = [
      { slots: 4 },
      { port: 5000 },
      { terminal: "cmux" },
      { tailscale: true },
      { startAtLogin: true },
    ];

    const results = await Promise.all(changes.map((c) => s.update(c)));

    for (const result of results) assert.equal(result.status, 0, result.err);
    assert.deepEqual(s.read(), Object.assign({}, ...changes));
  });
});

test("the names keep the order of the file, also of what cannot be used, but not what is no name", (context) => {
  const s = sandbox(context);
  s.write({
    repos: {
      "acme/shop": { path: "relative" },
      "/evil.example": { path: "/x" },
      widgets: { path: "/x" },
      "leo/shop": { path: "/srv/shop" },
    },
  });
  const config = readConfig(s.env);

  assert.deepEqual(config.names, ["acme/shop", "leo/shop"]);
  assert.deepEqual(Object.keys(config.repos), ["leo/shop"]);
  assert.match(config.repoProblems.widgets, /acme\/widgets/u);
});

test("the repo it was opened from is kept, and one that is not there any more is not used", async (context) => {
  const s = sandbox(context);
  s.write({ repos: { "acme/shop": { path: "/srv/shop" } }, current: 3 });
  assert.equal(readConfig(s.env).current, null);
  assert.equal(
    (await updateConfig(s.env, { current: "acme/shop" })).current,
    "acme/shop",
  );
  s.write({ repos: {}, current: "acme/shop" });
  assert.equal(readConfig(s.env).current, null);
});
