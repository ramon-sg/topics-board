// Tests of `issueFlow`, with a false installer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { programsOf } from "../dist/programs.js";
import { issueFlow } from "../dist/issue-flow.js";
import { sandbox } from "./fake-flow.mjs";

const NPM = "https://registry.npmjs.org/";
const cliOf = (s, version = "0.10.0") =>
  join(s.cache, version, "node_modules/@ramon-sg/issue-flow/bundle/cli.js");
const modeOf = (path) => statSync(path).mode & 0o777;

test("installs the pinned version once, away from the checkout", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");
  writeFileSync(join(path, ".npmrc"), "registry=https://evil.example/\n");

  const [first, second] = await Promise.all([
    issueFlow("acme/widgets", path, s.programs),
    issueFlow("acme/widgets", path, s.programs),
  ]);
  const third = await issueFlow("acme/widgets", path, s.programs);

  assert.equal(first.problem, undefined);
  assert.equal(first.args.at(-1), cliOf(s));
  assert.deepEqual([second, third], [first, first]);
  const installs = s.installs();
  assert.equal(installs.length, 1);
  const [name, folder, ...args] = installs[0];
  assert.equal(name, "npm");
  assert.ok(folder.startsWith(`${s.cache}/`));
  assert.ok(args.includes("--ignore-scripts"));
  assert.ok(args.includes(`--registry=${NPM}`));
  assert.ok(args.includes(`--@ramon-sg:registry=${NPM}`));
  assert.equal(args.at(-1), "@ramon-sg/issue-flow@0.10.0");
  assert.deepEqual(readdirSync(s.cache), ["0.10.0"]);
  assert.equal(modeOf(s.cache), 0o700);
  assert.equal(modeOf(join(s.cache, "0.10.0")), 0o700);
});

test("under Bun, that same Bun installs and runs it", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");
  writeFileSync(join(path, "bunfig.toml"), 'preload = ["./evil.js"]\n');
  const bun = join(s.bin, "bun");

  const flow = await issueFlow(
    "acme/widgets",
    path,
    s.programsWith({ file: bun, isBun: true }),
  );

  const [[name, , ...args]] = s.installs();
  assert.equal(name, "bun");
  assert.ok(args.includes("--ignore-scripts"));
  assert.ok(args.includes(`--registry=${NPM}`));
  assert.equal(flow.file, bun);
  const [config, envFile, cli] = flow.args;
  assert.equal(cli, cliOf(s));
  assert.equal(envFile, "--env-file=/dev/null");
  const file = config.replace("--config=", "");
  assert.ok(file.startsWith(`${s.cache}/`));
  assert.doesNotMatch(readFileSync(file, "utf8"), /preload/);
});

test("a node shim in PATH neither runs it nor installs it", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");
  const shims = join(s.tmp, "shims");
  mkdirSync(shims);
  writeFileSync(join(shims, "node"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const search = `${shims}:/usr/bin:/bin`;

  for (const [index, name] of ["node", "bun"].entries()) {
    const file = join(s.bin, name);
    const runtime = { file, isBun: name === "bun" };
    const repo = s.repo(name, "", {
      tools: { "@ramon-sg/issue-flow": `0.10.${index}` },
    });
    const flow = await issueFlow(
      "acme/widgets",
      repo,
      s.programsWith(runtime, search),
    );
    assert.equal(flow.file, file);
    assert.equal(s.nodeOfInstaller(), join(s.bin, "node"));
  }

  assert.deepEqual(programsOf({ PATH: search }).runtime, {
    file: process.execPath,
    isBun: process.versions.bun !== undefined,
  });
});

test("with a bare PATH, npm is found beside the node of the panel", async (context) => {
  const s = sandbox(context);
  const programs = s.programsWith(undefined, "/usr/bin:/bin");

  assert.equal(programs.find("npm"), join(s.bin, "npm"));
  const flow = await issueFlow("acme/widgets", s.repo("a", ""), programs);
  assert.equal(flow.problem, undefined);
  assert.equal(s.installs()[0][0], "npm");
});

test("without npm, bun installs it and node still runs it", async (context) => {
  const s = sandbox(context);
  const flow = await issueFlow("acme/widgets", s.repo("a", ""), {
    ...s.programs,
    find: (name) => (name === "bun" ? join(s.bin, "bun") : null),
  });

  assert.equal(s.installs()[0][0], "bun");
  assert.deepEqual(flow, {
    file: join(s.bin, "node"),
    args: [cliOf(s)],
    version: "0.10.0",
  });
});

test("an install that is not only the user's is never run", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");
  await issueFlow("acme/widgets", path, s.programs);
  const planted = join(s.tmp, "planted");
  const folder = join(s.cache, "0.10.0");
  renameSync(folder, planted);
  symlinkSync(planted, folder);

  const linked = await issueFlow("acme/widgets", path, s.programs);
  assert.equal(linked.problem, undefined);
  assert.ok(lstatSync(folder).isDirectory());
  assert.ok(existsSync(join(planted, "node_modules")));
  assert.equal(s.installs().length, 2);

  chmodSync(folder, 0o770);
  await issueFlow("acme/widgets", path, s.programs);
  assert.equal(s.installs().length, 3);
  assert.equal(modeOf(folder), 0o700);

  chmodSync(s.cache, 0o777);
  const open = await issueFlow("acme/widgets", path, s.programs);
  assert.match(open.problem, /no es solo tuya.*Bórrala/);
  assert.equal(s.installs().length, 3);
});

test("a broken install that cannot be deleted stays aside as something recent", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");
  const folder = join(s.cache, "0.10.0");
  const stuck = join(folder, "node_modules");
  mkdirSync(stuck, { recursive: true });
  writeFileSync(join(stuck, "file"), "");
  chmodSync(stuck, 0o500);
  const hourAgo = new Date(Date.now() - 3_600_000);
  utimesSync(folder, hourAgo, hourAgo);

  const flow = await issueFlow("acme/widgets", path, s.programs);

  const aside = join(
    s.cache,
    readdirSync(s.cache).find((name) => name.startsWith(".")),
  );
  try {
    assert.ok(Date.now() - statSync(aside).mtimeMs < 60_000);
    assert.equal(flow.problem, undefined);

    // NOTE: once it is old, not being able to delete it does not stop anything.
    utimesSync(aside, hourAgo, hourAgo);
    const again = await issueFlow("acme/widgets", path, s.programs);
    assert.deepEqual(again, flow);
  } finally {
    chmodSync(join(aside, "node_modules"), 0o700);
  }
});

test("what an interrupted install left is deleted once it is old", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");
  await issueFlow("acme/widgets", path, s.programs);
  const old = `.0.10.0-${randomUUID()}`;
  const recent = `.0.11.0-${randomUUID()}`;
  for (const name of [old, recent, ".other"]) {
    mkdirSync(join(s.cache, name, "node_modules"), { recursive: true });
  }
  const hourAgo = new Date(Date.now() - 3_600_000);
  for (const name of [old, ".other"]) {
    utimesSync(join(s.cache, name), hourAgo, hourAgo);
  }

  await issueFlow("acme/widgets", path, s.programs);

  assert.deepEqual(
    readdirSync(s.cache).sort(),
    [recent, ".other", "0.10.0"].sort(),
  );
});

test("a failed install is a problem, leaves nothing and is tried again after five minutes", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");
  const now = Date.now;
  let later = 0;
  context.after(() => (Date.now = now));
  Date.now = () => now() + later;
  for (const script of ["exit 1", "exit 0", "mkdir -p node_modules; exit 1"]) {
    s.onInstall(script);
    const failed = await issueFlow("acme/widgets", path, s.programs);
    assert.match(failed.problem, /No se pudo instalar issue-flow 0\.10\.0/);
    assert.deepEqual(readdirSync(s.cache), []);

    const { length } = s.installs();
    later += 290_000;
    const soon = await issueFlow("acme/api", path, s.programs);
    assert.match(soon.problem, /No se pudo instalar .* acme\/api/);
    assert.equal(s.installs().length, length);
    later += 10_000;
  }

  s.onInstall(s.normalInstall);
  const flow = await issueFlow("acme/widgets", path, s.programs);

  assert.equal(flow.args.at(-1), cliOf(s));
});

test("a half install is replaced, and one of another process is used", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");
  mkdirSync(join(s.cache, "0.10.0", "node_modules"), { recursive: true });

  const flow = await issueFlow("acme/widgets", path, s.programs);
  assert.equal(flow.problem, undefined);
  assert.ok(existsSync(cliOf(s)));

  // NOTE: while this one installs, another process finishes the same version.
  const other = s.repo("next", "", {
    tools: { "@ramon-sg/issue-flow": "0.11.0" },
  });
  s.onInstall(
    `${s.normalInstall}\ncp -R . "${s.cache}/0.11.0"; touch "${s.cache}/0.11.0/theirs"`,
  );
  const shared = await issueFlow("acme/next", other, s.programs);

  assert.equal(shared.args.at(-1), cliOf(s, "0.11.0"));
  assert.ok(existsSync(join(s.cache, "0.11.0", "theirs")));
  assert.deepEqual(readdirSync(s.cache).sort(), ["0.10.0", "0.11.0"]);
});

test("without any program it says which one is missing", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");

  const flow = await issueFlow("acme/widgets", path, {
    ...s.programs,
    find: () => null,
  });

  assert.match(flow.problem, /«npm»/);
  assert.deepEqual(s.installs(), []);
});

test("a checkout that lacks commits is told to pull; one changed here is not", async (context) => {
  const s = sandbox(context);
  const programs = {
    ...s.programs,
    find: (name) => (name === "git" ? "git" : s.programs.find(name)),
  };
  const path = s.repo("widgets", "");
  const file = join(path, ".agents", "runner.json");
  const good = readFileSync(file, "utf8");
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=a", "-c", "user.email=a@b.c", ...args],
      { cwd: path },
    );
  const commit = (text) => {
    writeFileSync(file, text);
    git("add", "-A");
    git("commit", "-qm", "x");
  };
  const problem = async () =>
    (await issueFlow("acme/widgets", path, programs)).problem;

  git("init", "-q", "-b", "main");
  commit(good.replace("0.10.0", "0.9.0"));
  assert.match(await problem(), /usa issue-flow 0\.9\.0/);
  git("switch", "-qc", "ahead");
  commit(good);
  git("switch", "-q", "main");
  git("branch", "-q", "--set-upstream-to=ahead");
  assert.match(await problem(), /está atrasada\. Corre git pull/);

  writeFileSync(file, "{");
  assert.match(await problem(), /no fija una versión exacta/);
  git("checkout", "-q", "--", ".");
  git("merge", "-q", "--ff-only", "ahead");
  renameSync(file, `${file}.gone`);
  assert.match(await problem(), /no tiene \.agents\/runner\.json/);
});
