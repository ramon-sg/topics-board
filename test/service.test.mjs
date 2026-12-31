// Tests of the automatic start, with a false `launchctl` and a home of their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  chooseRuntime,
  claudeIn,
  pathOf,
  plistOf,
  runtimesOf,
} from "../dist/launch-agent.js";
import { Installed } from "../dist/installed.js";
import { STOP_MS } from "../dist/server.js";
import { service } from "../dist/service.js";
import { mac } from "./fake-mac.mjs";
import { until } from "./panel.mjs";
import { launchctl } from "./fake-launchctl.mjs";
import { OTHERS, tailscale, to, web } from "./fake-tailscale.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = "gho_invented0000";
const PLACES = {
  runtime: "/opt/homebrew/bin/node",
  cli: "/Users/ana/Library/Application Support/topics-board/current/bundle/cli.js",
  log: "/Users/ana/Library/Logs/topics-board/topics-board.log",
  path: "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
};

async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

/** For what installs over a panel that runs, which `lsof` tells apart from another program. */
const withLsof = {
  skip: [...process.env.PATH.split(":"), "/usr/sbin"].some((folder) =>
    existsSync(join(folder, "lsof")),
  )
    ? false
    : "this computer has no lsof",
};

/** For what asks macOS itself how it reads the file. */
const withPlutil = {
  skip: process.platform === "darwin" ? false : "plutil is only on macOS",
};

const lint = (context, text) => {
  const file = join(mac(context).tmp, "x.plist");
  writeFileSync(file, text);
  execFileSync("/usr/bin/plutil", ["-lint", file]);
  return JSON.parse(
    execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], {
      encoding: "utf8",
    }),
  );
};

test("the same places give the same plist", () => {
  assert.equal(plistOf(PLACES), plistOf({ ...PLACES }));
});

test(
  "the plist has only stable absolute paths and one variable",
  withPlutil,
  (context) => {
    const data = lint(context, plistOf(PLACES));
    const { ExitTimeOut: exit, ThrottleInterval: throttle, ...rest } = data;
    assert.deepEqual(rest, {
      Label: "com.ramon-sg.topics-board",
      ProgramArguments: [PLACES.runtime, PLACES.cli, "serve"],
      EnvironmentVariables: { PATH: PLACES.path },
      RunAtLoad: true,
      KeepAlive: { SuccessfulExit: false },
      ProcessType: "Background",
      StandardOutPath: PLACES.log,
      StandardErrorPath: PLACES.log,
    });
    assert.ok(exit * 1000 > STOP_MS);
    assert.ok(throttle >= 10);
  },
);

const claude = `/Users/ana/<c> & "d" 'e'`;

test("the folder of Claude goes in the plist only if there is one", () => {
  const text = plistOf({ ...PLACES, claude });
  assert.ok(!text.includes("<c>"));
  assert.equal(claudeIn(text), claude);
  assert.equal(claudeIn(plistOf(PLACES)), null);
});

test("macOS reads that folder as it is", withPlutil, (context) => {
  const data = lint(context, plistOf({ ...PLACES, claude }));
  assert.deepEqual(data.EnvironmentVariables, {
    PATH: PLACES.path,
    CLAUDE_CONFIG_DIR: claude,
  });
});

const cli = `/Users/ana/<a> & "b" 'c'/cli.js`;

test("every value of the plist is escaped", () => {
  assert.ok(!plistOf({ ...PLACES, cli }).includes("<a>"));
});

test("macOS reads an escaped value as it was", withPlutil, (context) => {
  const data = lint(context, plistOf({ ...PLACES, cli }));
  assert.equal(data.ProgramArguments[1], cli);
});

test("the PATH has the folders of the programs, without those of a session", (context) => {
  const s = mac(context);
  const folder = (...parts) => {
    const path = join(s.tmp, ...parts);
    mkdirSync(path, { recursive: true });
    return path;
  };
  const put = (path, name) =>
    writeFileSync(join(path, name), "#!/bin/sh\n", { mode: 0o755 });
  const shims = folder("cmux-cli-shims", "abc");
  const passing = folder("bun-node-1a2b");
  const shell = folder("fnm_multishells", "12_34", "bin");
  const good = folder("good", "bin");
  const other = folder("other", "bin");
  for (const path of [shims, passing, shell]) {
    for (const name of ["claude", "node", "gh"]) put(path, name);
  }
  put(good, "gh");
  put(good, "node");
  put(other, "claude");
  const PATH = [shims, passing, shell, other, "/usr/bin", good].join(":");

  const { path } = pathOf({ HOME: join(s.tmp, "home"), PATH, GH_TOKEN: TOKEN });
  const folders = path.split(":");
  assert.ok(folders.includes(good) && folders.includes(other));
  assert.deepEqual(folders.slice(-4), [
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ]);
  for (const bad of [shims, passing, shell]) assert.ok(!folders.includes(bad));
  assert.equal(new Set(folders).size, folders.length);
});

test("the runtime is the first that works with a bare environment", async (context) => {
  const s = mac(context);
  const make = (name, body) => {
    const folder = join(s.tmp, name);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, name.split("-")[0]);
    writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
  };
  const home = join(s.tmp, "home");
  const missing = join(s.tmp, "none", "node");
  const shim = make("node-shim", "echo 'No version is set' >&2; exit 1");
  const old = make("node-old", "echo v18.20.0");
  const liar = make("node-liar", "echo hello");
  const needy = make("node-needy", '[ -n "$SECRET" ] && echo v24.0.0');
  const outside = make("bun-ok", '[ "$PWD" = / ] && echo 1.4.5');
  const node = make("node-ok", "echo v24.23.0");
  process.env.SECRET = "1";
  context.after(() => delete process.env.SECRET);

  const bad = [missing, shim, old, liar, needy];
  assert.equal(await chooseRuntime([...bad, outside, node], home), outside);
  assert.equal(await chooseRuntime([...bad, node], home), node);
  assert.equal(await chooseRuntime(bad, home), null);
});

test("a path that survives an upgrade goes before that of a version", () => {
  const all = runtimesOf("/Users/ana");
  assert.equal(all.at(-1), process.execPath);
  assert.ok(all.indexOf("/opt/homebrew/bin/node") < all.length - 1);
});

async function setup(context, more = {}) {
  // NOTE: these run in order, and the folder of `mac` says what has to end.
  let end = () => {};
  context.after(() => end());
  const s = mac(context);
  const t = tailscale(s);
  const l = launchctl(s);
  end = l.end;
  const home = join(s.tmp, "home");
  const source = join(s.tmp, "npx-cache", "topics-board");
  mkdirSync(join(home, ".config", "agent-kitchen"), { recursive: true });
  const board = join(home, ".config", "agent-kitchen", "board.json");
  const port = await freePort();
  writeFileSync(board, JSON.stringify({ port, other: 1, tailscale: false }));

  /** The package as another version of it, in a folder that goes away. */
  const release = (version) => {
    cpSync(join(ROOT, "bundle"), join(source, "bundle"), { recursive: true });
    writeFileSync(
      join(source, "package.json"),
      JSON.stringify({ name: "topics-board", version, type: "module" }),
    );
  };
  release("1.0.0");

  const said = [];
  const env = {
    HOME: home,
    PATH: `${s.bin}:/usr/bin:/bin`,
    GH_TOKEN: TOKEN,
    ANTHROPIC_API_KEY: TOKEN,
  };
  const run = async (what, options = {}) => {
    said.length = 0;
    return service(what, {
      env,
      source,
      platform: "darwin",
      uid: 501,
      runtimes: [process.execPath],
      times: { healthMs: 15_000, stopMs: 15_000, pollMs: 50 },
      say: (line) => said.push(line),
      warn: (line) => said.push(line),
      canDraw: false,
      ...more,
      ...options,
    });
  };
  const support = join(home, "Library", "Application Support", "topics-board");

  return {
    ...s,
    t,
    l,
    home,
    port,
    board,
    release,
    source,
    env,
    breakIt: () =>
      writeFileSync(
        join(source, "bundle", "cli.js"),
        'console.error("se rompió"); process.exit(1);',
      ),
    run,
    support,
    plist: `${support}.plist`,
    oldPlist: join(
      home,
      "Library",
      "LaunchAgents",
      "com.ramon-sg.topics-board.plist",
    ),
    log: join(home, "Library", "Logs", "topics-board", "topics-board.log"),
    said: () => said.join("\n"),
    settings: () => JSON.parse(readFileSync(board, "utf8")),
    health: async () =>
      (await fetch(`http://127.0.0.1:${port}/api/health`)).json(),
  };
}

test(
  "install, twice, a new version, status and remove",
  withLsof,
  async (context) => {
    const s = await setup(context);

    assert.equal(await s.run("install"), 0, s.said());
    assert.match(s.said(), new RegExp(`http://127\\.0\\.0\\.1:${s.port}`));
    assert.deepEqual(await s.health(), {
      ok: true,
      name: "topics-board",
      version: "1.0.0",
    });
    assert.deepEqual(s.settings(), {
      port: s.port,
      other: 1,
      tailscale: false,
    });
    const first = readFileSync(s.plist, "utf8");
    assert.equal(statSync(s.plist).mode & 0o777, 0o644);
    assert.ok(first.includes(join(s.support, "current", "bundle", "cli.js")));
    assert.ok(!first.includes(TOKEN));
    assert.ok(!first.includes("npx-cache"));
    // NOTE: so `app install` also works from the copy.
    assert.deepEqual(
      readdirSync(join(s.support, "current", "bundle", "app")).sort(),
      readdirSync(join(ROOT, "bundle", "app")).sort(),
    );

    assert.equal(await s.run("install"), 0, s.said());
    assert.equal(readFileSync(s.plist, "utf8"), first);
    assert.deepEqual(s.l.changes(), ["bootstrap", "bootout", "bootstrap"]);

    for (const version of ["1.1.0", "1.2.0"]) {
      s.release(version);
      assert.equal(await s.run("install"), 0, s.said());
      assert.deepEqual(await s.health(), {
        ok: true,
        name: "topics-board",
        version,
      });
    }
    assert.equal(readFileSync(s.plist, "utf8"), first);
    assert.deepEqual(readdirSync(s.support).sort(), [
      "1.1.0",
      "1.2.0",
      "current",
    ]);
    assert.equal(readlinkSync(join(s.support, "current")), "1.2.0");

    s.script("gh", `echo "Token: ${TOKEN}"; exit 0`);
    assert.equal(await s.run("status"), 0, s.said());
    assert.match(s.said(), /1\.2\.0/);
    assert.match(s.said(), new RegExp(String(s.port)));
    assert.ok(s.said().includes(s.log));
    assert.ok(!s.said().includes(TOKEN));

    // NOTE: the folder may have things of others, as the settings of the app.
    writeFileSync(join(s.support, "theirs.txt"), "x");
    assert.equal(await s.run("remove"), 0, s.said());
    assert.equal(s.l.loaded(), null);
    assert.ok(!existsSync(s.plist));
    assert.deepEqual(readdirSync(s.support), ["theirs.txt"]);
    assert.match(s.said(), /topics-board link --off/);
    assert.deepEqual(s.t.changes(), []);
    await assert.rejects(s.health());

    assert.equal(await s.run("remove"), 0);
    assert.match(s.said(), /no está en segundo plano/);
  },
);

test(
  "installing takes away the link of the port it had before",
  withLsof,
  async (context) => {
    const s = await setup(context);
    const old = s.port + 1 > 65_535 ? s.port - 1 : s.port + 1;
    s.t.set({ serve: web(old, to(old)) });
    await s.run("install");
    assert.match(s.said(), new RegExp(`tailscale serve --http=${old} off`));

    const ports = join(s.home, ".cache", "topics-board", "link", "ports.json");
    mkdirSync(dirname(ports), { recursive: true, mode: 0o700 });
    writeFileSync(ports, `[${old}]`);
    assert.equal(await s.run("install"), 0, s.said());
    assert.deepEqual(s.t.serve(), OTHERS);
    s.t.set({ down: true });
    assert.equal(await s.run("install"), 0, s.said());
    assert.doesNotMatch(s.said(), /Tailscale/);
  },
);

test(
  "the service knows the folder of Claude of the person",
  withLsof,
  async (context) => {
    const s = await setup(context);
    const claude = join(s.home, "claude work");
    mkdirSync(join(claude, "sessions"), { recursive: true });
    const env = { ...s.env, CLAUDE_CONFIG_DIR: claude };

    assert.equal(await s.run("install", { env }), 0, s.said());
    assert.equal(claudeIn(readFileSync(s.plist, "utf8")), claude);
    // NOTE: as seen by the service, whatever this terminal has.
    await s.run("status");
    assert.ok(s.said().includes(`Claude: ${claude}`), s.said());

    await s.run("install");
    assert.equal(claudeIn(readFileSync(s.plist, "utf8")), null);
    await s.run("status", { env });
    assert.ok(
      s.said().includes(`Claude: ${join(s.home, ".claude")}`),
      s.said(),
    );
  },
);

for (const [name, value] of [
  ["is relative", "claude"],
  ["is not there", "/nowhere/claude"],
  ["is a file", fileURLToPath(import.meta.url)],
]) {
  test(`a folder of Claude that ${name} is not written, and it is told`, async (context) => {
    const s = await setup(context);
    const env = { ...s.env, CLAUDE_CONFIG_DIR: value };
    assert.equal(await s.run("install", { env }), 0, s.said());
    assert.equal(claudeIn(readFileSync(s.plist, "utf8")), null);
    assert.match(s.said(), /CLAUDE_CONFIG_DIR/);
  });
}

test("a gh without a session under launchd is told, never its token", async (context) => {
  const s = await setup(context);
  await s.run("install");
  s.script(
    "gh",
    `[ -z "$GH_TOKEN" ] && echo "bad ${TOKEN}" >&2 && exit 1; exit 0`,
  );

  await s.run("status");
  assert.match(s.said(), /gh auth login/);
  assert.ok(!s.said().includes(TOKEN));
});

for (const where of ["plist", "oldPlist"]) {
  test(`a ${where} that is not ours is not touched`, async (context) => {
    const s = await setup(context);
    mkdirSync(dirname(s[where]), { recursive: true });
    const theirs = "<plist><dict><key>Label</key></dict></plist>";
    writeFileSync(s[where], theirs);

    for (const what of ["install", "remove"]) {
      assert.equal(await s.run(what), 1);
      assert.match(s.said(), /no lo puso topics-board/);
      assert.equal(readFileSync(s[where], "utf8"), theirs);
    }
    assert.deepEqual([s.l.changes(), existsSync(s.support)], [[], false]);
  });
}

test("a service with that name from another file is not touched", async (context) => {
  const s = await setup(context);
  s.l.load({ plist: "/Users/ana/other.plist", pid: 0 });
  for (const what of ["install", "remove"]) {
    assert.equal(await s.run(what), 1);
    assert.match(s.said(), /\/Users\/ana\/other\.plist/);
  }
  assert.deepEqual(s.l.changes(), []);
});

test("a port used by another program is told before installing", async (context) => {
  const s = await setup(context);
  const server = createServer();
  await new Promise((done) => server.listen(s.port, "127.0.0.1", done));
  context.after(() => server.close());

  assert.equal(await s.run("install"), 1);
  assert.match(s.said(), new RegExp(`${s.port} está ocupado`));
  assert.deepEqual([s.l.changes(), existsSync(s.plist)], [[], false]);
});

const QUICK = { healthMs: 3000, stopMs: 5000, pollMs: 50 };

test("a first install that does not start says why and leaves nothing", async (context) => {
  const s = await setup(context);
  mkdirSync(dirname(s.log), { recursive: true });
  writeFileSync(s.log, "from before\n");
  s.breakIt();

  assert.equal(await s.run("install", { times: QUICK }), 1);
  assert.match(s.said(), /se rompió/);
  assert.doesNotMatch(s.said(), /from before/);
  assert.ok(s.said().includes(s.log));
  assert.match(s.said(), /no quedó en segundo plano/);
  assert.equal(s.l.loaded(), null);
  assert.deepEqual(
    [existsSync(s.plist), existsSync(s.support)],
    [false, false],
  );
});

for (const version of ["1.1.0", "1.0.0"]) {
  test(
    `a ${version} that crashes gives back the 1.0.0 that ran`,
    withLsof,
    async (context) => {
      const s = await setup(context);
      assert.equal(await s.run("install"), 0, s.said());
      const plist = readFileSync(s.plist, "utf8");
      s.release(version);
      s.breakIt();

      assert.equal(await s.run("install", { times: QUICK }), 1);
      assert.match(s.said(), /se rompió/);
      assert.match(s.said(), /corre otra vez la versión 1\.0\.0/);
      assert.deepEqual(await s.health(), {
        ok: true,
        name: "topics-board",
        version: "1.0.0",
      });
      assert.equal(readFileSync(s.plist, "utf8"), plist);
      assert.deepEqual(readdirSync(s.support).sort(), ["1.0.0", "current"]);
    },
  );
}

for (const [signal, code, isBroken] of [
  ["SIGINT", 130, false],
  ["SIGHUP", 129, false],
  ["SIGTERM", 143, true],
]) {
  const end = isBroken ? "the old one is back" : "the new one is in";
  test(
    `${signal} while the versions change waits until ${end}`,
    withLsof,
    async (context) => {
      const s = await setup(context);
      await s.run("install");
      s.release("1.1.0");
      if (isBroken) s.breakIt();
      const main = join(s.tmp, "main.mjs");
      const options = {
        env: s.env,
        source: s.source,
        platform: "darwin",
        uid: 501,
        runtimes: [process.execPath],
        times: isBroken ? QUICK : { ...QUICK, healthMs: 15_000 },
        canDraw: false,
      };
      writeFileSync(
        main,
        `import { service } from ${JSON.stringify(join(ROOT, "dist/service.js"))};
const say = (line) => console.log(line);
process.exitCode = await service("install", { ...${JSON.stringify(options)}, say, warn: say });`,
      );
      const child = spawn(process.execPath, [main]);
      context.after(() => child.kill("SIGKILL"));
      let out = "";
      let isSent = false;
      child.stdout.on("data", (chunk) => {
        out += chunk;
        if (isSent || !out.includes("Cerrando el panel")) return;
        isSent = true;
        child.kill(signal);
        setTimeout(() => child.kill(signal), 100);
      });
      const ended = await new Promise((done) => {
        child.on("close", (...how) => done(how));
      });

      assert.deepEqual(ended, [code, null], out);
      assert.equal(out.match(/Terminando/g)?.length, 1, out);
      const version = isBroken ? "1.0.0" : "1.1.0";
      assert.deepEqual(await s.health(), {
        ok: true,
        name: "topics-board",
        version,
      });
      assert.ok(!existsSync(`${s.support}.lock`));
    },
  );
}

test("the signals are as before once it ends, well or not", async (context) => {
  const s = await setup(context);
  const count = () =>
    ["SIGINT", "SIGTERM", "SIGHUP"].map((one) => process.listenerCount(one));
  const before = count();
  assert.equal(await s.run("install"), 0, s.said());
  assert.deepEqual(count(), before);
  s.breakIt();
  assert.equal(await s.run("install", { times: QUICK }), 1);
  assert.deepEqual(count(), before);
});

const occupy = async (context, port) => {
  const server = createServer();
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  context.after(() => server.close());
  return server.address().port;
};

test("a port changed to a busy one leaves the old panel running", async (context) => {
  const s = await setup(context);
  await s.run("install");
  const busy = await occupy(context, 0);
  writeFileSync(s.board, JSON.stringify({ port: busy }));

  assert.equal(await s.run("install"), 1);
  assert.match(s.said(), new RegExp(`${busy} está ocupado`));
  assert.deepEqual(s.l.changes(), ["bootstrap"]);
  assert.deepEqual(await s.health(), {
    ok: true,
    name: "topics-board",
    version: "1.0.0",
  });
});

test("a service that is stopped does not hide a port held by a terminal", async (context) => {
  const s = await setup(context);
  await s.run("install");
  process.kill(s.l.loaded().pid, "SIGKILL");
  await new Promise((resolve) => setTimeout(resolve, 200));
  await occupy(context, s.port);

  assert.equal(await s.run("install"), 1);
  assert.match(s.said(), new RegExp(`${s.port} está ocupado`));
  assert.deepEqual(s.l.changes(), ["bootstrap"]);
});

test("of two installs at once, one goes on and the other says so", async (context) => {
  const s = await setup(context);
  const said = [[], []];
  const codes = await Promise.all(
    said.map((lines) => {
      const add = (line) => lines.push(line);
      return s.run("install", { say: add, warn: add });
    }),
  );

  assert.deepEqual([...codes].sort(), [0, 1]);
  assert.match(said[codes.indexOf(1)].join("\n"), /Otro topics-board on/);
  assert.deepEqual(await s.health(), {
    ok: true,
    name: "topics-board",
    version: "1.0.0",
  });
  assert.deepEqual(s.l.changes(), ["bootstrap"]);
  assert.deepEqual(
    readdirSync(dirname(s.support)).filter((name) => /lock/.test(name)),
    [],
  );
});

test("what another run is copying stays, and what a dead one left goes", async (context) => {
  const s = await setup(context);
  const alive = `.topics-board-${process.ppid}-abc`;
  const dead = ".topics-board-99999999-abc";
  for (const name of [alive, dead]) {
    mkdirSync(join(s.support, name), { recursive: true });
  }
  assert.equal(await s.run("install"), 0, s.said());
  assert.deepEqual(
    readdirSync(s.support).sort(),
    [alive, "1.0.0", "current"].sort(),
  );
});

test("a version that cannot take its place gives it back to the one there was", async (context) => {
  const s = await setup(context);
  const installed = new Installed(s.support);
  installed.place(installed.stage(s.source)).keep();
  const copy = installed.stage(s.source);
  rmSync(copy.folder, { recursive: true });

  assert.throws(() => installed.place(copy));
  assert.equal(installed.version(), "1.0.0");
  assert.ok(existsSync(installed.cli()));
});

test("a folder that cannot be written is told without the words of the system", async (context) => {
  if (process.getuid() === 0) return;
  const s = await setup(context);
  const library = dirname(s.support);
  mkdirSync(library, { recursive: true });
  chmodSync(library, 0o500);

  const code = await s.run("install");
  chmodSync(library, 0o700);
  assert.equal(code, 1);
  assert.match(s.said(), /permiso/);
  assert.doesNotMatch(s.said(), /EACCES|EPERM/);
});

for (const [name, put] of [
  ["a folder", (path) => mkdirSync(path)],
  ["a link to another place", (path) => symlinkSync("/usr", path)],
  [
    "a link to a version that is not of the panel",
    (path) => {
      mkdirSync(join(dirname(path), "3.0.0"));
      symlinkSync("3.0.0", path);
    },
  ],
]) {
  test(`a current that is ${name} is not touched`, async (context) => {
    const s = await setup(context);
    await s.run("install");
    const current = join(s.support, "current");
    rmSync(current);
    put(current);

    assert.equal(await s.run("install"), 1);
    assert.ok(s.said().includes(current), s.said());
    assert.deepEqual(s.l.changes(), ["bootstrap"]);

    assert.equal(await s.run("remove"), 0, s.said());
    assert.ok(readdirSync(s.support).includes("current"));
    assert.ok(!existsSync(join(s.support, "1.0.0")));
    assert.ok(!existsSync(s.plist));
  });
}

test("a support folder that is a link stays, and the rest is removed", async (context) => {
  const s = await setup(context);
  const real = join(s.tmp, "elsewhere");
  mkdirSync(real);
  mkdirSync(dirname(s.support), { recursive: true });
  symlinkSync(real, s.support);
  assert.equal(await s.run("install"), 0, s.said());

  assert.equal(await s.run("remove"), 0, s.said());
  assert.deepEqual([readlinkSync(s.support), readdirSync(real)], [real, []]);
  assert.ok(!existsSync(s.plist));
});

test(
  "a plist edited by hand is replaced with a warning, and only that one",
  withLsof,
  async (context) => {
    const s = await setup(context);
    await s.run("install");
    await s.run("install");
    assert.doesNotMatch(s.said(), /a mano/);
    assert.match(s.said(), /Cerrando el panel/);
    assert.match(s.said(), /Esperando/);

    const text = readFileSync(s.plist, "utf8");
    writeFileSync(s.plist, text.replace("<integer>30<", "<integer>31<"));
    assert.equal(await s.run("install"), 0);
    assert.match(s.said(), /a mano/);
    assert.equal(readFileSync(s.plist, "utf8"), text);
  },
);

test("without a runtime that works nothing is installed", async (context) => {
  const s = await setup(context, { runtimes: ["/nowhere/node"] });
  assert.equal(await s.run("install"), 1);
  assert.match(s.said(), /Node 20/);
  assert.ok(!existsSync(s.plist) && !existsSync(s.support));
});

test("a runtime in a folder of its version is warned of", async (context) => {
  const s = await setup(context);
  const folder = join(s.tmp, "node", "24.23.0", "bin");
  mkdirSync(folder, { recursive: true });
  symlinkSync(realpathSync(process.execPath), join(folder, "node"));
  if (process.versions.bun !== undefined) return;

  assert.equal(await s.run("install", { runtimes: [join(folder, "node")] }), 0);
  assert.match(s.said(), /topics-board on/);
});

test("in another system the service says it is only for macOS", async (context) => {
  const s = await setup(context, { platform: "linux" });
  for (const what of ["install", "remove", "status"]) {
    assert.equal(await s.run(what), 1);
    assert.match(s.said(), /macOS/);
  }
  assert.deepEqual(s.l.calls(), []);
});

test("a log over 1 MB starts again with the service", async (context) => {
  const s = await setup(context);
  mkdirSync(dirname(s.log), { recursive: true });
  writeFileSync(s.log, "x".repeat(1_048_577));

  assert.equal(await s.run("install"), 0, s.said());
  assert.ok(statSync(s.log).size < 10_000);
});

test("nothing is left where macOS starts it with the session", async (context) => {
  const s = await setup(context);
  assert.equal(await s.run("install"), 0, s.said());
  assert.ok(!existsSync(s.oldPlist));
  assert.match(s.said(), /No arranca solo/);
  assert.match(s.said(), /board:off/);
});

/** Leaves it as 0.2.0 did: with its file among those macOS starts with the session. */
const asBefore = async (s) => {
  assert.equal(await s.run("install"), 0, s.said());
  mkdirSync(dirname(s.oldPlist), { recursive: true });
  renameSync(s.plist, s.oldPlist);
  s.l.load({ ...s.l.loaded(), plist: s.oldPlist });
};

test("one that started with the session is told, and turned off whole", async (context) => {
  const s = await setup(context);
  await asBefore(s);
  assert.equal(await s.run("status"), 0, s.said());
  assert.match(s.said(), /arranca con tu sesión/);

  assert.equal(await s.run("remove"), 0, s.said());
  assert.equal(s.l.loaded(), null);
  assert.deepEqual(
    [s.plist, s.oldPlist, s.support].map((path) => existsSync(path)),
    [false, false, false],
  );
});

for (const isBroken of [false, true]) {
  test(
    `on over one that started with the session leaves it without that${isBroken ? ", also if the new one fails" : ""}`,
    withLsof,
    async (context) => {
      const s = await setup(context);
      await asBefore(s);
      s.release("1.1.0");
      if (isBroken) s.breakIt();
      const times = isBroken ? { times: QUICK } : {};
      assert.equal(await s.run("install", times), isBroken ? 1 : 0, s.said());
      assert.deepEqual(
        [existsSync(s.oldPlist), s.l.loaded().plist],
        [false, s.plist],
      );
      const { version } = await s.health();
      assert.equal(version, isBroken ? "1.0.0" : "1.1.0");
    },
  );
}

test("off with one open in a terminal says where it is closed", async (context) => {
  const s = await setup(context);
  const server = createServer((socket) => {
    const body = '{"ok":true,"name":"topics-board","version":"1.0.0"}';
    socket.on("error", () => {});
    socket.end(
      `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
    );
  });
  await new Promise((done) => server.listen(s.port, "127.0.0.1", done));
  context.after(() => server.close());
  assert.equal(await s.run("remove"), 0);
  assert.match(s.said(), /Ctrl-C/);
});

test(
  "the real launchd starts from a file that is not in LaunchAgents",
  {
    // NOTE: only where the computer is thrown away afterwards.
    skip:
      process.platform === "darwin" && process.env.GITHUB_ACTIONS === "true"
        ? false
        : "only in the CI of macOS",
  },
  async (context) => {
    const { tmp } = mac(context);
    const label = "com.ramon-sg.topics-board-test";
    const domain = `gui/${process.getuid()}`;
    const file = join(tmp, "one.plist");
    const text = plistOf({ ...PLACES, runtime: "/bin/sleep", cli: "60" })
      .replace("com.ramon-sg.topics-board", label)
      .replace("<string>serve</string>", "")
      .replaceAll(PLACES.log, join(tmp, "log"));
    writeFileSync(file, text, { mode: 0o644 });
    const tell = (...args) => execFileSync("/bin/launchctl", args);
    tell("bootstrap", domain, file);
    context.after(() => tell("bootout", `${domain}/${label}`));
    const look = () => String(tell("print", `${domain}/${label}`));
    assert.match(look(), /^\tpath = .+one\.plist$/mu);
    await until(async () => /^\tstate = running$/mu.test(look()), 10_000);
  },
);

test(
  "on publishes it if there is Tailscale and shows the address; --no-tailscale takes it away",
  withLsof,
  async (context) => {
    const s = await setup(context);
    writeFileSync(s.board, JSON.stringify({ port: s.port }));
    assert.equal(await s.run("install"), 0, s.said());
    const link = `http://mac-ana.tail1.ts.net:${s.port}/`;
    assert.ok(s.said().includes(`En el teléfono: ${link}`), s.said());
    assert.ok(s.t.serve().TCP[s.port]);

    assert.equal(await s.run("install", { isLocal: true }), 0, s.said());
    assert.doesNotMatch(s.said(), /En el teléfono/);
    assert.match(readFileSync(s.plist, "utf8"), /--no-tailscale/);
    await until(async () => s.t.serve().TCP[s.port] === undefined, 10_000);
  },
);
