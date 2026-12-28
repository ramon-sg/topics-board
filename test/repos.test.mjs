// Tests of `readRepo` and `readRepos`, with made-up repos and a false `bun` and `npx`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { programsOf } from "../dist/programs.js";
import { readRepo, readRepos } from "../dist/repos.js";

const fixture = (name) =>
  readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), "utf8");

// The false runner writes its arguments in the repo and then runs `answer.sh` there.
const RUNNER = `#!/bin/sh
printf '%s\\n' "$(basename "$0")" "$@" > args.txt
. ./answer.sh
`;

function sandbox(context) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "topics-board-repos-")));
  context.after(() => rmSync(tmp, { recursive: true, force: true }));
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  for (const name of ["bun", "npx"]) {
    writeFileSync(join(bin, name), RUNNER, { mode: 0o755 });
  }
  const env = { HOME: join(tmp, "home"), PATH: `${bin}:/usr/bin:/bin` };
  return {
    tmp,
    programs: programsOf(env),
    repo(name, answer, runner = {}) {
      const path = join(tmp, name);
      mkdirSync(join(path, ".agents"), { recursive: true });
      mkdirSync(join(path, "docs", "topics"), { recursive: true });
      writeFileSync(join(path, "answer.json"), answer);
      writeFileSync(join(path, "answer.sh"), "cat answer.json\n");
      const data = {
        runner: "bun",
        tools: { "@ramon-sg/issue-flow": "0.10.0" },
        ...runner,
      };
      writeFileSync(join(path, ".agents/runner.json"), JSON.stringify(data));
      return path;
    },
  };
}

const args = (path) =>
  readFileSync(join(path, "args.txt"), "utf8").trimEnd().split("\n");

test("of three repos, one moved and one with newer data do not stop the third", async (context) => {
  const s = sandbox(context);
  const good = s.repo("widgets", fixture("widgets-v3"));
  const newer = s.repo("next", JSON.stringify({ dataVersion: 9 }));

  const read = await readRepos(
    {
      "acme/gone": { path: join(s.tmp, "gone"), permissions: "auto" },
      "acme/next": { path: newer, permissions: "auto" },
      "acme/widgets": { path: good, permissions: "auto" },
    },
    s.programs,
  );

  assert.deepEqual(
    read.map(({ repo }) => repo),
    ["acme/gone", "acme/next", "acme/widgets"],
  );
  assert.match(read[0].problem, /No existe la carpeta.*«path».*board\.json/);
  assert.match(read[1].problem, /Actualiza topics-board/);
  assert.equal(read[2].problem, undefined);
  assert.equal(read[2].dataVersion, 3);
  assert.equal(read[2].topics.length, 2);
  assert.equal(read[2].topics[0].prs[0].branch, "feat/list");
  assert.equal(read[2].concessions.length, 1);
  assert.equal(read[2].pendingStubs.length, 1);
});

test("runs the pinned version with the runner of the repo", async (context) => {
  const s = sandbox(context);
  const tail = ["@ramon-sg/issue-flow@0.10.0", "topics", "list", "--json"];
  const withBun = s.repo("a", fixture("widgets-v3"));
  const withNode = s.repo("b", fixture("widgets-v3"), { runner: "node" });

  await readRepo("acme/widgets", withBun, s.programs);
  await readRepo("acme/widgets", withNode, s.programs);

  assert.deepEqual(args(withBun), ["bun", "x", "--bun", ...tail]);
  assert.deepEqual(args(withNode), ["npx", "--yes", ...tail]);
});

test("version 2 has no branches nor dates", async (context) => {
  const s = sandbox(context);
  const data = JSON.parse(fixture("widgets-v3"));
  data.dataVersion = 2;
  for (const pr of data.topics[0].prs) {
    delete pr.branch;
    delete pr.updatedAt;
    delete pr.mergedAt;
  }
  const path = s.repo("widgets", JSON.stringify(data));

  const read = await readRepo("acme/widgets", path, s.programs);

  const [pr] = read.topics[0].prs;
  assert.equal(read.dataVersion, 2);
  assert.deepEqual([pr.branch, pr.updatedAt, pr.mergedAt], [null, null, null]);
});

test("a repo that only hosts work is not a problem", async (context) => {
  const s = sandbox(context);
  const path = s.repo("api", fixture("hosts-only-v2"));

  const read = await readRepo("acme/api", path, s.programs);

  assert.equal(read.problem, undefined);
  assert.deepEqual(read.groups, []);
});

test("a repo without the topics folder says how to add it", async (context) => {
  const s = sandbox(context);
  const path = s.repo("api", fixture("hosts-only-v2"));
  rmSync(join(path, "docs"), { recursive: true });

  const read = await readRepo("acme/api", path, s.programs);

  assert.match(read.problem, /issue-flow topics setup/);
});

test("a runner.json that cannot be used runs nothing and says what to do", async (context) => {
  const s = sandbox(context);
  const flow = (version) => ({ tools: { "@ramon-sg/issue-flow": version } });
  const cases = [
    [{ runner: "deno" }, /runner\.json/],
    [{ tools: {} }, /runner\.json/],
    [flow("latest"), /runner\.json/],
    [flow("^0.10.0"), /runner\.json/],
    [flow("0.10.0 --evil"), /runner\.json/],
    [flow("0.9.0"), /0\.10\.0.*agent-kitchen apply/],
  ];

  for (const [index, [runner, expected]] of cases.entries()) {
    const path = s.repo(`r${index}`, fixture("widgets-v3"), runner);
    const read = await readRepo("acme/widgets", path, s.programs);
    assert.match(read.problem, expected);
    assert.equal(existsSync(join(path, "args.txt")), false);
  }

  const bare = s.repo("bare", "");
  rmSync(join(bare, ".agents"), { recursive: true });
  const read = await readRepo("acme/widgets", bare, s.programs);
  assert.match(read.problem, /no tiene \.agents\/runner\.json/);
});

test("data of the wrong shape is a problem that names the field", async (context) => {
  const s = sandbox(context);
  const cases = [
    ["not json", /JSON/],
    ["[]", /agent-kitchen apply/],
    [JSON.stringify({ dataVersion: 1 }), /agent-kitchen apply/],
  ];
  const change = (edit) => {
    const data = JSON.parse(fixture("widgets-v3"));
    edit(data);
    return JSON.stringify(data);
  };
  cases.push(
    [change((data) => (data.topics = null)), /«topics»/],
    [change((data) => (data.topics[1].state = "lost")), /«topics\[1\]\.state»/],
    [
      change((data) => (data.topics[0].issue.url = "javascript:alert(1)")),
      /«topics\[0\]\.issue\.url»/,
    ],
    [
      change((data) => delete data.topics[0].prs[0].branch),
      /«topics\[0\]\.prs\[0\]\.branch»/,
    ],
    [change((data) => (data.repo = "acme/other")), /acme\/other/],
  );

  for (const [index, [answer, expected]] of cases.entries()) {
    const path = s.repo(`r${index}`, answer);
    const read = await readRepo("acme/widgets", path, s.programs);
    assert.match(read.problem ?? "none", expected);
  }
});

test("a command that fails, hangs or never stops writing is a problem", async (context) => {
  const s = sandbox(context);
  const cases = [
    [
      `echo "issue-flow: fetch failed in $PWD: https://me:secret@example.com" >&2; exit 1`,
      /fetch failed in \.: https:\/\/example\.com/,
    ],
    ["sleep 30", /tardó/],
    ["yes", /demasiado/],
  ];

  for (const [index, [script, expected]] of cases.entries()) {
    const path = s.repo(`r${index}`, "");
    writeFileSync(join(path, "answer.sh"), script);
    const started = Date.now();
    const read = await readRepo("acme/widgets", path, s.programs, {
      timeoutMs: 1500,
      maxBytes: 200_000,
    });
    assert.match(read.problem, expected);
    assert.ok(Date.now() - started < 10_000);
  }
});

test("without the runner's program it says which one is missing", async (context) => {
  const s = sandbox(context);
  const path = s.repo("widgets", fixture("widgets-v3"));

  const read = await readRepo("acme/widgets", path, {
    ...s.programs,
    find: () => null,
  });

  assert.match(read.problem, /«bun»/);
});
