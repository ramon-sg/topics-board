// Tests of the command line, as built and as bundled, and of what the package publishes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mac } from "./fake-mac.mjs";
import { tailscale } from "./fake-tailscale.mjs";
import { repoHere } from "../dist/opened-from.js";
import { renderSheet } from "../dist/web/sheets.js";
import { until } from "./panel.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const own = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

const run = (cli, ...args) =>
  spawnSync(process.execPath, [join(ROOT, cli), ...args], {
    encoding: "utf8",
  });

for (const cli of ["dist/cli.js", "bundle/cli.js"]) {
  test(`${cli} --version prints the package's version`, () => {
    const result = run(cli, "--version");

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${own.version}\n`);
  });
}

for (const args of [["--help"], ["-h"], []]) {
  test(`${JSON.stringify(args)} prints the help`, () => {
    const result = run("dist/cli.js", ...args);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Uso: topics-board/);
    assert.match(result.stdout, /--version/);
  });
}

for (const args of [
  ["--nope"],
  ["nope"],
  ["serve", "more"],
  ["--port", "5000"],
  ["serve", "--port"],
  ["app"],
  ["app", "nope"],
  ["app", "install", "more"],
  ["app", "install", "--port", "5000"],
  ["link", "more"],
  ["serve", "--off"],
  ["on", "--no-app"],
  ["link", "--no-tailscale"],
  ["serve", "--repo", "acme/widgets"],
  ["link", "--off", "--repo", "acme/widgets"],
  ["service"],
  ["service", "nope"],
  ["service", "status", "--port", "5000"],
]) {
  test(`${args.join(" ")} is bad usage`, () => {
    const result = run("dist/cli.js", ...args);

    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /--help/);
  });
}

test("the package has the bundle and no runtime dependencies", () => {
  const [pack] = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: ROOT,
      encoding: "utf8",
    }),
  );

  assert.deepEqual(pack.files.map((file) => file.path).sort(), [
    "LICENSE",
    "README.es.md",
    "README.md",
    "bundle/app/build-lock.json",
    "bundle/app/build.mjs",
    "bundle/app/icon.icns",
    "bundle/app/main.cjs",
    "bundle/app/offline.css",
    "bundle/app/offline.html",
    "bundle/cli.js",
    "bundle/web/app.js",
    "bundle/web/gabarito-OFL.txt",
    "bundle/web/gabarito.woff2",
    "bundle/web/icon-180.png",
    "bundle/web/icon-192.png",
    "bundle/web/icon-512.png",
    "bundle/web/icon.svg",
    "bundle/web/index.html",
    "bundle/web/manifest.webmanifest",
    "bundle/web/style.css",
    "package.json",
  ]);
  assert.equal(own.dependencies, undefined);
});

for (const port of ["80", "65536", "-1", "4e3", ""]) {
  test(`serve does not take port ${JSON.stringify(port)}`, () => {
    const result = run("dist/cli.js", "serve", `--port=${port}`);

    assert.equal(result.status, 2);
    assert.match(result.stderr, /1024 a 65535/);
  });
}

// NOTE: with false `cmux` and `tailscale`, first in the PATH: never the real ones.
function serve(context, cli, port) {
  const s = mac(context);
  s.script("tailscale", "exit 1");
  const env = {
    HOME: join(s.tmp, "home"),
    PATH: `${s.bin}:/usr/bin:/bin`,
  };
  const child = spawn(
    process.execPath,
    [resolve(ROOT, cli), "serve", "--port", String(port)],
    { env },
  );
  context.after(() => child.kill("SIGKILL"));
  const got = { child, out: "", err: "" };
  child.stdout.on("data", (chunk) => (got.out += chunk));
  child.stderr.on("data", (chunk) => (got.err += chunk));
  got.end = new Promise((done) => child.on("close", done));
  got.ready = new Promise((done, reject) => {
    child.stdout.on("data", () => {
      const url = /http:\/\/127\.0\.0\.1:\d+/.exec(got.out)?.[0];
      if (url !== undefined) done(url);
    });
    child.on("close", () => reject(new Error(got.err)));
  });
  got.ready.catch(() => {});
  return got;
}

for (const [cli, signal] of [
  ["dist/cli.js", "SIGTERM"],
  ["bundle/cli.js", "SIGINT"],
]) {
  test(`${cli} serve answers until ${signal}`, async (context) => {
    const panel = serve(context, cli, 0);
    const url = await panel.ready;

    const health = await (await fetch(`${url}/api/health`)).json();
    assert.deepEqual(health, {
      ok: true,
      name: "topics-board",
      version: own.version,
    });
    const page = await (await fetch(url)).text();
    assert.match(page, /<title>Temas<\/title>/);
    const board = await (await fetch(`${url}/api/board`)).json();
    assert.deepEqual([board.cards, board.settings.port], [[], 4790]);

    // NOTE: the page and the app with its window hidden, which never leave by themselves.
    for (const query of ["", "?quiet=1"]) {
      const events = await fetch(`${url}/api/events${query}`);
      assert.equal(events.status, 200);
      events.text().catch(() => {});
    }
    const start = Date.now();
    panel.child.kill(signal);
    assert.equal(await panel.end, 0);
    assert.ok(Date.now() - start < 10_000);
  });
}

test("with Tailscale down the panel works, and is published when it starts", async (context) => {
  const s = mac(context);
  const t = tailscale(s);
  t.set({ down: true });
  const other = createServer();
  await new Promise((done) => other.listen(0, "127.0.0.1", done));
  const { port } = other.address();
  await new Promise((done) => other.close(done));
  const env = { HOME: join(s.tmp, "home"), PATH: `${s.bin}:/usr/bin:/bin` };
  const folder = join(env.HOME, ".config", "agent-kitchen");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "board.json"),
    JSON.stringify({ port, tailscale: true }),
  );
  const child = spawn(process.execPath, [join(ROOT, "dist/cli.js"), "serve"], {
    env,
    stdio: "ignore",
  });
  context.after(() => child.kill("SIGKILL"));
  const board = async () => {
    try {
      return await (await fetch(`http://127.0.0.1:${port}/api/board`)).json();
    } catch {
      return null;
    }
  };
  await until(async () => (await board()) !== null, 10_000);
  assert.equal((await board()).link, null);

  t.set({ down: false });
  const link = `http://mac-ana.tail1.ts.net:${port}`;
  await until(async () => (await board()).link === link, 15_000);
  const settings = renderSheet(
    { kind: "settings", slots: 1 },
    { board: await board(), offline: false },
  );
  assert.ok(settings.text.includes(link));
  const ended = new Promise((done) => child.on("close", done));
  child.kill("SIGTERM");
  assert.equal(await ended, 0);
  assert.ok(t.serve().TCP[port].HTTP);
});

test("each repo gets its own address: the first opens the panel and the next finds it open", async (context) => {
  const s = mac(context);
  s.script("tailscale", "exit 1");
  const home = join(s.tmp, "home");
  const file = join(home, ".config", "agent-kitchen", "board.json");
  const other = createServer();
  await new Promise((done) => other.listen(0, "127.0.0.1", done));
  const { port } = other.address();
  await new Promise((done) => other.close(done));
  mkdirSync(dirname(file), { recursive: true });
  for (const name of ["shop", "site", "new"]) {
    mkdirSync(join(s.tmp, name, "docs", "topics"), { recursive: true });
  }

  const repos = Object.fromEntries(
    ["shop", "site"].map((name) => [
      `acme/${name}`,
      { path: join(s.tmp, name) },
    ]),
  );
  writeFileSync(file, JSON.stringify({ port, repos }));
  const open = (cwd) => {
    const child = spawn(
      process.execPath,
      [join(ROOT, "dist/cli.js"), "serve"],
      { cwd, env: { HOME: home, PATH: `${s.bin}:/usr/bin:/bin` } },
    );
    const run = { child, out: "", err: "" };
    context.after(() => child.kill("SIGKILL"));
    child.stdout.on("data", (chunk) => (run.out += chunk));
    child.stderr.on("data", (chunk) => (run.err += chunk));
    run.end = new Promise((done) => child.on("close", done));
    return run;
  };
  const current = () => JSON.parse(readFileSync(file, "utf8")).current;

  const first = open(join(s.tmp, "shop", "docs"));
  await until(async () => first.out.includes("Ctrl-C"), 10_000);
  assert.ok(first.out.startsWith(`Panel en http://127.0.0.1:${port}/shop\n`));
  assert.equal(current(), "acme/shop");

  const second = open(join(s.tmp, "site"));
  assert.equal(await second.end, 0);
  assert.ok(
    second.out.includes(`ya está abierto: http://127.0.0.1:${port}/site`),
  );
  assert.equal(current(), "acme/site");

  assert.deepEqual(repoHere({ HOME: home }, join(s.tmp, "shop", "docs")), {
    name: "acme/shop",
    path: "/shop",
  });
  assert.equal(repoHere({ HOME: home }, join(s.tmp, "new")), null);

  const unknown = open(join(s.tmp, "new"));
  assert.equal(await unknown.end, 0);
  assert.match(unknown.err, /no está en el panel.*agent-kitchen apply/u);
  assert.equal(current(), "acme/site");
});

test("when an upgrade removes its runtime the panel ends, to be started again", async (context) => {
  const s = mac(context);
  s.script("tailscale", "exit 1");
  const runtime = join(s.tmp, "runtime");
  writeFileSync(runtime, "");
  const main = join(s.tmp, "main.mjs");
  writeFileSync(
    main,
    `import { serve } from ${JSON.stringify(join(ROOT, "dist/serve.js"))};
process.exit(await serve(process.env, { port: 0 }, "9.9.9", {
  file: ${JSON.stringify(runtime)},
  checkMs: 50,
}));`,
  );
  const child = spawn(process.execPath, [main], {
    env: { HOME: join(s.tmp, "home"), PATH: `${s.bin}:/usr/bin:/bin` },
  });
  context.after(() => child.kill("SIGKILL"));
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (err += chunk));
  let code;
  child.on("close", (ended) => (code = ended));
  await until(() => out.includes("http://"), 10_000);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(code, undefined);

  rmSync(runtime);
  await until(() => code !== undefined, 10_000);
  assert.equal(code, 1);
  assert.ok(err.includes(runtime), err);
});

test("a busy port ends with 1, says what to do and no other is tried", async (context) => {
  const other = createServer();
  await new Promise((done) => other.listen(0, "127.0.0.1", done));
  context.after(() => other.close());
  const { port } = other.address();
  const panel = serve(context, "dist/cli.js", port);

  assert.equal(await panel.end, 1);
  assert.equal(panel.out, "");
  assert.match(
    panel.err,
    new RegExp(`El puerto ${port} está ocupado.*board\\.json`),
  );
});

test("a package without its page says so, not that the port is wrong", async (context) => {
  const s = mac(context);
  mkdirSync(join(s.tmp, "bundle"));
  copyFileSync(join(ROOT, "package.json"), join(s.tmp, "package.json"));
  const cli = join(s.tmp, "bundle", "cli.js");
  copyFileSync(join(ROOT, "bundle/cli.js"), cli);
  const panel = serve(context, cli, 0);

  assert.equal(await panel.end, 1);
  assert.match(panel.err, /^El paquete de topics-board está incompleto/);
  assert.doesNotMatch(panel.err, /puerto/);
});

test("with Tailscale it is published by itself and shows its address for the phone, unless it is told not to", async (context) => {
  const s = mac(context);
  const t = tailscale(s);
  const home = join(s.tmp, "home");
  const folder = join(home, ".config", "agent-kitchen");
  const repo = join(s.tmp, "shop");
  mkdirSync(folder, { recursive: true });
  mkdirSync(repo);
  const other = createServer();
  await new Promise((done) => other.listen(0, "127.0.0.1", done));
  const { port } = other.address();
  await new Promise((done) => other.close(done));
  writeFileSync(
    join(folder, "board.json"),
    JSON.stringify({ port, repos: { "acme/shop": { path: repo } } }),
  );
  const open = (...more) => {
    const child = spawn(
      process.execPath,
      [join(ROOT, "dist/cli.js"), "serve", ...more],
      { cwd: repo, env: { HOME: home, PATH: `${s.bin}:/usr/bin:/bin` } },
    );
    context.after(() => child.kill("SIGKILL"));
    const run = { child, out: "" };
    child.stdout.on("data", (chunk) => (run.out += chunk));
    run.end = new Promise((done) => child.on("close", done));
    return run;
  };
  const phone = `En el teléfono: http://mac-ana.tail1.ts.net:${port}/shop\n`;

  const first = open();
  await until(async () => first.out.includes(phone), 10_000);
  const again = open();
  assert.equal(await again.end, 0);
  assert.ok(again.out.includes(phone), again.out);
  first.child.kill("SIGTERM");
  await first.end;
  assert.equal(first.out.split(phone).length, 2);

  // NOTE: what the one before left published is taken away.
  const local = open("--no-tailscale");
  await until(async () => t.serve().TCP[port] === undefined, 10_000);
  await until(async () => local.out.includes("Ctrl-C"), 10_000);
  assert.doesNotMatch(local.out, /En el teléfono/u);
});
