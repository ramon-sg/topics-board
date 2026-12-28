// Tests of `issueFlow`, with a false installer.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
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

test("without npm it installs with bun, and without node it runs with bun", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");
  writeFileSync(join(path, "bunfig.toml"), 'preload = ["./evil.js"]\n');
  const { find } = s.programs;
  const bun = join(s.tmp, "bin", "bun");

  const flow = await issueFlow("acme/widgets", path, {
    ...s.programs,
    find: (name) => (name === "bun" ? bun : name === "sh" ? find(name) : null),
  });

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

test("a failed install is a problem, leaves nothing and is tried again", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", "");
  for (const script of ["exit 1", "exit 0", "mkdir -p node_modules; exit 1"]) {
    s.onInstall(script);
    const failed = await issueFlow("acme/widgets", path, s.programs);
    assert.match(failed.problem, /No se pudo instalar issue-flow 0\.10\.0/);
    assert.deepEqual(readdirSync(s.cache), []);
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

  assert.match(flow.problem, /«node»/);
  assert.deepEqual(s.installs(), []);
});
