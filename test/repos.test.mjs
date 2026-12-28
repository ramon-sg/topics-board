// Tests of `readRepo` and `readRepos`, with made-up repos and a false `issue-flow`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readRepo, readRepos } from "../dist/repos.js";
import { sandbox } from "./fake-flow.mjs";

const fixture = (name) =>
  readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), "utf8");

const args = (path) => JSON.parse(readFileSync(join(path, "args.txt"), "utf8"));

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

test("runs the pinned version in the repo, whatever its runner", async (context) => {
  const s = sandbox(context);
  const answer = fixture("widgets-v3");
  const paths = [
    s.repo("a", answer),
    s.repo("b", answer, { runner: "node" }),
    s.repo("c", answer, { runner: "deno" }),
  ];

  for (const path of paths) {
    const read = await readRepo("acme/widgets", path, s.programs);
    assert.equal(read.problem, undefined);
    const [cli, ...rest] = args(path);
    assert.match(cli, /cache\/topics-board\/issue-flow\/0\.10\.0\//);
    assert.deepEqual(rest, ["topics", "list", "--json"]);
  }
  assert.equal(s.installs().length, 1);
});

test("an install that fails is a problem of its repo only", async (context) => {
  const s = sandbox(context);
  const good = s.repo("widgets", fixture("widgets-v3"));
  await readRepo("acme/widgets", good, s.programs);
  s.onInstall("exit 1");
  const bad = s.repo("api", fixture("hosts-only-v2"), {
    tools: { "@ramon-sg/issue-flow": "0.11.0" },
  });

  const read = await readRepos(
    { "acme/api": { path: bad }, "acme/widgets": { path: good } },
    s.programs,
  );

  assert.match(read[0].problem, /No se pudo instalar issue-flow 0\.11\.0/);
  assert.equal(read[1].topics.length, 2);
});

test("a name that is not valid is left out and told, not the rest", async (context) => {
  const s = sandbox(context);
  const read = async (edit) => {
    const data = JSON.parse(fixture("widgets-v3"));
    edit(data);
    const path = s.repo("widgets", JSON.stringify(data));
    return readRepo("acme/widgets", path, s.programs);
  };
  const ids = ({ topics }) => topics.map(({ id }) => id);

  for (const id of ["acme/api:cart", "acme/other", "-x", "a b", "A", ""]) {
    const one = await read((data) => (data.topics[1].id = id));
    assert.equal(one.problem, undefined);
    assert.deepEqual(ids(one), ["list"]);
    assert.deepEqual(one.rejected, ["topics[1].id"]);
  }

  const repeated = await read((data) => (data.topics[1].id = "list"));
  assert.deepEqual(ids(repeated), ["list"]);
  assert.deepEqual(repeated.rejected, ["topics[1].id"]);

  const group = await read((data) => (data.groups[0].id = "x:y"));
  assert.deepEqual(group.groups, []);
  assert.deepEqual(group.rejected, ["groups[0].id"]);

  for (const repo of ["acme", "acme/..", "acme/a/b", "acme/a:b", "a b/c"]) {
    const one = await read((data) => (data.topics[1].repo = repo));
    assert.deepEqual(one.rejected, ["topics[1].repo"]);
  }

  const references = await read((data) => {
    data.topics[1].waitingFor = ["list", "acme/api:pay", "acme/api:x:y", "B"];
  });
  assert.deepEqual(references.topics[1].waitingFor, ["list", "acme/api:pay"]);
  assert.deepEqual(references.rejected, [
    "topics[1].waitingFor[2]",
    "topics[1].waitingFor[3]",
  ]);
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
      `printf '\\033[31missue-flow: fetch failed: https://me:p@ss@example.com/x\\007\\n' >&2; echo "at /secret/place" >&2; exit 1`,
      /: issue-flow: fetch failed: https:\/\/example\.com\/x\. /,
    ],
    [
      `echo "Error: token abc in $PWD" >&2; exit 1`,
      /^No se pudo leer acme\/widgets\. Corre issue-flow topics list/,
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
    assert.doesNotMatch(read.problem, /secret|abc|p@ss/);
    assert.ok(Date.now() - started < 10_000);
  }
});
