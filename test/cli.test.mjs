// Tests of the command line, as built and as bundled, and of what the package publishes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mac } from "./fake-mac.mjs";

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
    assert.deepEqual([board.cards, board.settings.port], [[], 4780]);

    panel.child.kill(signal);
    assert.equal(await panel.end, 0);
  });
}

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
