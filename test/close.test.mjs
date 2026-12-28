// Tests of `closeTopic`, with real git in temporary folders. The processes it sees and
// signals are only those each test starts.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { buildBoard } from "../dist/board.js";
import { closePreview, closeTopic } from "../dist/close.js";
import { messages } from "../dist/messages.js";
import { readCheckout } from "../dist/worktrees.js";
import { config, input, mac, pr, SILENT, topic } from "./fake-mac.mjs";
import * as fakes from "./fake-mac.mjs";

// NOTE: a busy computer may take seconds to end a process or to run git. Each wait ends as
// soon as it can, and what hangs still fails.
const test = (name, run) => nodeTest(name, { timeout: 120_000 }, run);
const TIMES = { ...fakes.TIMES, lookMs: 1000, closeMs: 1000, exitMs: 10_000 };

/** For what never ends by itself, where each wait is whole. */
const STUBBORN = { ...TIMES, exitMs: 3000 };

const REMOVE = (path) => `git worktree remove "${path}"\n`;

function setup(context, { folder = "wt list" } = {}) {
  const s = mac(context);
  const main = s.repo("widgets", "{}");
  const wt = join(s.tmp, folder);
  const origin = join(s.tmp, "origin.git");
  const git = (cwd, ...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Ana",
        "-c",
        "user.email=ana@example.com",
        "-c",
        "protocol.file.allow=always",
        ...args,
      ],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  const commit = (cwd, file, text = file) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, "add", file);
    git(cwd, "commit", "-m", file);
  };

  git(s.tmp, "init", "--bare", "-b", "main", origin);
  git(main, "init", "-b", "main");
  writeFileSync(join(main, ".gitignore"), ".env\n");
  git(main, "add", ".");
  git(main, "commit", "-m", "first");
  git(main, "remote", "add", "origin", origin);
  git(main, "push", "origin", "main");
  mkdirSync(dirname(wt), { recursive: true });
  git(main, "worktree", "add", "-b", "feat/list", wt);
  commit(wt, "list.txt");
  git(wt, "push", "origin", "feat/list");
  writeFileSync(join(main, "answer.sh"), REMOVE(wt));

  const sessions = join(s.tmp, "sessions");
  mkdirSync(sessions);
  const children = [];
  context.after(() => {
    for (const { child } of children) child.kill("SIGKILL");
  });
  const signals = [];
  const extra = [];
  let program = "/usr/local/bin/node";

  /** Starts a process that says when it is ready. */
  const start = async (
    cwd,
    { stubborn = false, as = program, command = "node server.js", real } = {},
  ) => {
    const code = `${stubborn ? 'process.on("SIGTERM", () => {});' : ""}
      setInterval(() => {}, 1000); console.log("ready");`;
    const child = spawn(process.execPath, ["-e", code], {
      cwd,
      stdio: ["ignore", "pipe", "ignore"],
    });
    children.push({ child, cwd, program: as, command, real });
    await once(child.stdout, "data");
    return child;
  };
  const isUp = (child) => child.exitCode === null && child.signalCode === null;
  const base = {
    ppid: 1,
    uid: process.getuid(),
  };
  const processes = {
    list: async () => [
      { ...base, pid: process.pid, cwd: "/", program: "node" },
      ...extra,
      ...children
        .filter(({ child }) => isUp(child))
        .map(({ child, cwd, program: name }) => ({
          ...base,
          pid: child.pid,
          cwd,
          program: name,
        })),
    ],
    commandOf: async (pid) =>
      children.find(({ child }) => child.pid === pid && isUp(child))?.command ??
      null,
    executablesOf: async (pids) =>
      new Map(
        children
          .filter(({ child }) => pids.includes(child.pid) && isUp(child))
          .map(({ child, program: name, real = name }) => [child.pid, [real]]),
      ),
  };
  const signal = (pid, name) => {
    assert.ok(children.some(({ child }) => child.pid === pid));
    signals.push([pid, name]);
    process.kill(pid, name);
  };

  const writeSession = (name, data) =>
    writeFileSync(
      join(sessions, name),
      typeof data === "string"
        ? data
        : JSON.stringify({ startedAt: 1, ...data }),
    );

  const terminal = (more = {}) => ({
    ref: "workspace:1",
    title: "list",
    current_directory: main,
    window: "W1",
    ...more,
  });
  s.setCmux({ workspaces: [terminal()] });

  let one = topic("list", "done", {
    prs: [pr({ state: "MERGED", mergedAt: "2027-01-10T09:00:00Z" })],
  });
  let reading = {};
  const read = async () =>
    input([one], {
      config: config({
        repos: { "acme/widgets": { path: main, permissions: "auto" } },
      }),
      worktrees: { "acme/widgets": await readCheckout(main, s.programs) },
      workspaces: s.cmuxState().workspaces.map((each) => ({
        ref: each.ref,
        title: each.title,
        cwd: each.current_directory,
      })),
      ...reading,
    });
  const close = async (more = {}) =>
    closeTopic(buildBoard(await read()).cards[0], {
      programs: s.programs,
      read,
      sessionsFolder: sessions,
      processes,
      signal,
      times: TIMES,
      ...more,
    });

  const preview = async () =>
    closePreview(buildBoard(await read()).cards[0], {
      programs: s.programs,
      read,
    });

  /** Locks the worktree as `issue-flow` does while Claude runs. */
  const lock = (pid, reason = `claude session issue-flow ${pid}`) =>
    git(main, "worktree", "lock", "--reason", reason, wt);

  /** Starts an idle Claude in the worktree and what launched it, with the lock. */
  const launched = async (options = {}) => {
    const claude = await start(wt);
    writeSession("1.json", { pid: claude.pid, cwd: wt, status: "idle" });
    const flow = await start(main, { command: FLOW, ...options });
    lock(flow.pid);
    return { claude, flow };
  };

  return {
    ...s,
    lock,
    launched,
    main,
    wt,
    origin,
    git,
    commit,
    start,
    isUp,
    extra,
    signals,
    processes,
    writeSession,
    terminal,
    read,
    close,
    preview,
    setTopic: (more) => (one = { ...one, ...more }),
    setReading: (more) => (reading = more),
    pruned: () =>
      existsSync(join(main, "args.txt"))
        ? JSON.parse(readFileSync(join(main, "args.txt"), "utf8")).slice(1)
        : null,
    /** Fails if anything was touched. */
    async untouched(child) {
      assert.ok(existsSync(wt));
      assert.deepEqual(signals, []);
      assert.ok(isUp(child));
      assert.equal(existsSync(join(main, "args.txt")), false);
      assert.equal(s.cmuxCalls("workspace close").length, 0);
    },
  };
}

/** What the panel runs, as `ps` shows it. */
const CLI = "/x y/node_modules/@ramon-sg/issue-flow/bundle/cli.js";
const FLOW = `/opt/bin/node ${CLI} topics start list`;

/** Checks that something stops the closing before anything is touched. */
const stops = (name, reason, prepare, options) =>
  test(`${name}: ${reason}, and nothing is touched`, async (context) => {
    const s = setup(context, options);
    const child = await s.start(s.wt);
    await prepare(s, child);

    assert.equal(await s.close(), reason);
    await s.untouched(child);
  });

test("ends what runs there, frees the lock, prunes and closes the terminal", async (context) => {
  const s = setup(context);
  const claude = await s.start(join(s.wt));
  mkdirSync(join(s.wt, "node_modules"));
  writeFileSync(join(s.wt, ".env"), "A=1");
  const stubborn = await s.start(join(s.wt, "node_modules"), {
    stubborn: true,
  });
  const outside = await s.start(s.main);
  const beside = await s.start(s.tmp);
  s.writeSession("1.json", { pid: claude.pid, cwd: s.wt, status: "idle" });
  s.lock(claude.pid, `claude session list (pid ${claude.pid})`);

  assert.equal(await s.close({ times: STUBBORN }), null);

  assert.deepEqual(s.pruned(), ["worktree", "prune", "--only", s.wt, "--yes"]);
  assert.equal(existsSync(s.wt), false);
  assert.deepEqual(s.cmuxState().workspaces, []);
  assert.deepEqual([claude, stubborn, outside, beside].map(s.isUp), [
    false,
    false,
    true,
    true,
  ]);
  assert.deepEqual(s.signals, [
    [claude.pid, "SIGTERM"],
    [stubborn.pid, "SIGTERM"],
    [stubborn.pid, "SIGKILL"],
  ]);
});

stops("a changed file", "dirty", (s) =>
  writeFileSync(join(s.wt, "list.txt"), "other"),
);
stops("a new file", "dirty", (s) => {
  s.git(s.main, "config", "status.showUntrackedFiles", "no");
  writeFileSync(join(s.wt, "new.txt"), "");
});
stops("a change git was told to ignore", "dirty", (s) => {
  s.git(s.wt, "update-index", "--assume-unchanged", "list.txt");
  writeFileSync(join(s.wt, "list.txt"), "other");
});
stops("a merge half done", "dirty", (s) => {
  s.git(s.main, "commit", "--allow-empty", "-m", "second");
  s.git(s.wt, "merge", "--no-ff", "--no-commit", "main");
});
stops("a rebase half done", "dirty", (s) => {
  s.git(s.wt, "-c", "sequence.editor=echo break >", "rebase", "-i", "HEAD~1");
});
stops("a submodule", "dirty", (s) => {
  s.git(s.wt, "submodule", "add", s.origin, "part");
  s.git(s.wt, "commit", "-m", "part");
  s.git(s.wt, "push", "origin", "feat/list");
});
stops("another worktree inside", "dirty", (s) => {
  writeFileSync(join(s.main, ".git", "info", "exclude"), "inner\n");
  s.git(s.main, "worktree", "add", "-b", "feat/x", join(s.wt, "inner"));
});
stops("a commit not pushed", "unpushed", (s) => s.commit(s.wt, "more.txt"));
stops("a lock set by hand", "locked", (s) =>
  s.git(s.main, "worktree", "lock", "--reason", "en uso", s.wt),
);
stops("a lock without a reason", "locked", (s) =>
  s.git(s.main, "worktree", "lock", s.wt),
);
stops("the panel in there", "own", (s) => {
  s.extra.push({
    pid: process.pid,
    ppid: 1,
    uid: process.getuid(),
    cwd: join(s.wt, "src"),
    program: "node",
  });
  s.processes.list = async () => s.extra;
});
stops("the shell that started the panel in there", "own", (s) => {
  const shell = { ppid: 1, uid: process.getuid(), program: "-zsh" };
  s.processes.list = async () => [
    { ...shell, pid: process.pid, ppid: 700, cwd: "/" },
    { ...shell, pid: 700, cwd: s.wt },
  ];
});
stops("a busy session", "working", (s, child) =>
  s.writeSession("1.json", { pid: child.pid, cwd: s.wt, status: "busy" }),
);
stops("a session that waits", "working", (s, child) =>
  s.writeSession("1.json", {
    pid: child.pid,
    cwd: join(s.wt, "src"),
    name: "other",
    status: "waiting",
  }),
);
stops("a session whose file is half written", "working", (s, child) =>
  s.writeSession(`${child.pid}.json`, '{"pid": '),
);
stops("a topic that is no longer over", "kept", (s) =>
  s.setTopic({ state: "in-progress" }),
);
stops("a repo that could not be read now", "kept", (s) => {
  const { close, read } = s;
  const repos = [{ repo: "acme/widgets", problem: "x" }];
  s.close = () => close({ read: async () => ({ ...(await read()), repos }) });
});

stops("a topic with another PR open", "kept", (s) =>
  s.setTopic({
    prs: [
      pr({ state: "MERGED", mergedAt: "2027-01-10T09:00:00Z" }),
      pr({ number: 9, branch: "feat/list-2" }),
    ],
  }),
);
stops("a topic being started", "kept", (s) =>
  s.setReading({ starting: new Set(["acme/widgets:list"]) }),
);
for (const [as, command, real] of [
  ["/home/ana/.local/bin/claude", "claude"],
  ["claude", "claude --resume x"],
  [
    "/home/ana/.local/share/claude/versions/2.1.3",
    "/home/ana/.local/share/claude/versions/2.1.3 --resume x",
  ],
  ["node", "/home/ana/.local/bin/claude --continue"],
  ["node", "node /x/node_modules/@anthropic-ai/claude-code/cli.js -c"],
  ["bun", "bun /x y/node_modules/.bin/claude"],
  ["/Applications/Some.app/Contents/Resources/claude", "claude"],
  ["node_modules/.bin/claude", "node_modules/.bin/claude --continue"],
  ["./claude", "./claude -c"],
  ["../my tools/claude", "../my tools/claude"],
  ["node", "node node_modules/.bin/claude"],
  ["node", "node /x/@anthropic-ai/claude-agent-sdk/cli.js --print"],
  ["bun", "../bin/bun node_modules/@anthropic-ai/claude-agent-sdk/cli.js"],
  ["cc", "cc -c", "/home/ana/.local/share/claude/versions/2.1.3"],
  ["cc", "cc", "/home/ana/.local/share/claude/versions/b/2.1/x/MacOS/claude"],
  ["cc", "cc", "/x/@anthropic-ai/claude-code-darwin-arm64/claude"],
]) {
  stops(
    `a Claude without its file (${as}: ${command}, ${real})`,
    "working",
    (s) => s.start(s.wt, { as, command, real }),
  );
}
stops("a process whose executable cannot be read", "working", (s) => {
  s.processes.executablesOf = async () => new Map();
});
test("a program that only names Claude is not one", async (context) => {
  const s = setup(context);
  for (const [as, command] of [
    [
      "/Applications/cmux.app/x/cmux",
      "/Applications/cmux.app/x/cmux hooks claude inbox-wait",
    ],
    ["node", "node /x/server.js claude"],
    ["vim", "vim notes/claude"],
    ["cmux", "cmux hooks claude inbox-wait"],
    ["bin/cmux", "bin/cmux hooks claude spool-forwarder"],
    ["/bin/zsh", "/bin/zsh -c source /home/ana/.claude/shell-snapshots/a.sh"],
  ]) {
    await s.start(s.wt, { as, command });
  }

  assert.equal(await s.close(), null);
});

stops("a Claude and no folder of sessions", "working", async (s) => {
  await s.start(s.wt, { as: "claude", command: "claude" });
  const { close } = s;
  s.close = () => close({ sessionsFolder: join(s.tmp, "none") });
});
stops("a process whose command cannot be read", "working", (s) => {
  s.processes.commandOf = async () => null;
});
stops("the program of the panel in there", "own", (s) => {
  mkdirSync(join(s.wt, "bundle"));
  writeFileSync(join(s.wt, "bundle", "cli.js"), "");
  const link = join(s.tmp, "topics-board");
  symlinkSync(join(s.wt, "bundle", "cli.js"), link);
  const { close } = s;
  s.close = async () => {
    const [, before] = process.argv;
    process.argv[1] = link;
    try {
      return await close();
    } finally {
      process.argv[1] = before;
    }
  };
});

/** Makes git ignore a folder of every checkout. */
const ignore = (s, ...names) =>
  writeFileSync(join(s.main, ".git", "info", "exclude"), names.join("\n"));

stops("a clone in an ignored folder", "dirty", (s) => {
  ignore(s, "tmp/");
  mkdirSync(join(s.wt, "tmp", "deep"), { recursive: true });
  s.git(s.wt, "clone", s.origin, join(s.wt, "tmp", "deep", "copy"));
});
stops("a clone in node_modules", "dirty", (s) => {
  ignore(s, "node_modules/");
  mkdirSync(join(s.wt, "node_modules"));
  s.git(s.wt, "clone", s.origin, join(s.wt, "node_modules", "copy"));
});
stops("a worktree of another repo in an ignored folder", "dirty", (s) => {
  ignore(s, "tmp/");
  s.git(s.origin, "worktree", "add", "-b", "x", join(s.wt, "tmp", "x"), "main");
});
stops("an ignored folder that cannot be searched", "dirty", (s) => {
  ignore(s, "tmp/");
  const shut = join(s.wt, "tmp");
  mkdirSync(shut, { mode: 0o000 });
  const { close } = s;
  s.close = async () => {
    try {
      return await close();
    } finally {
      chmodSync(shut, 0o700);
    }
  };
});
stops("a search that takes too long", "dirty", (s) => {
  s.script("find", "sleep 20");
  const { find } = s.programs;
  s.programs.find = (name) =>
    name === "find" ? join(s.bin, name) : find(name);
  const { close } = s;
  s.close = () => close({ times: { ...TIMES, searchMs: 200 } });
});

test("who does not want to know of a repo inside may say so", async (context) => {
  const s = setup(context);
  s.git(s.wt, "clone", s.origin, "inner");
  writeFileSync(join(s.main, ".git", "info", "exclude"), "inner\n");
  assert.equal(await s.close({ onNested: undefined }), "dirty");
});

test("the repo inside that stops the closing is named", async (context) => {
  const s = setup(context);
  const named = async () => {
    const paths = [];
    const reason = await s.close({ onNested: (path) => paths.push(path) });
    return [reason, ...paths];
  };
  ignore(s, "tmp/", "inner");
  const deep = join(s.wt, "tmp", "ñandú b");
  mkdirSync(deep, { recursive: true });
  s.git(s.wt, "clone", s.origin, join(deep, "copy"));
  assert.deepEqual(await named(), ["dirty", "tmp/ñandú b/copy"]);

  rmSync(join(deep, "copy"), { recursive: true });
  s.git(s.main, "worktree", "add", "-b", "feat/x", join(s.wt, "inner"));
  assert.deepEqual(await named(), ["dirty", "inner"]);

  // NOTE: with changes of its own, those are what there is to say.
  s.git(s.main, "worktree", "remove", "--force", join(s.wt, "inner"));
  writeFileSync(join(s.wt, "new.txt"), "");
  assert.deepEqual(await named(), ["dirty"]);
  assert.match(messages.close.nested("tmp/copy"), /tmp\/copy/);
});

test("a session that gets busy after the last look is not ended", async (context) => {
  const s = setup(context);
  const claude = await s.start(s.wt, { as: "claude", command: "claude" });
  const say = (status) =>
    s.writeSession("1.json", { pid: claude.pid, cwd: s.wt, status });
  say("idle");
  const { list } = s.processes;
  let looks = 0;
  s.processes.list = async () => {
    looks += 1;
    if (looks === 3) say("busy");
    return list();
  };

  assert.equal(await s.close(), "working");
  await s.untouched(claude);
});

test("each signal looks at the sessions again", async (context) => {
  const s = setup(context);
  const first = await s.start(s.wt, { stubborn: true });
  const claude = await s.start(s.wt, { as: "claude", command: "claude" });
  const say = (status) =>
    s.writeSession("1.json", { pid: claude.pid, cwd: s.wt, status });
  const signals = [];
  const closeWith = (turn) => {
    say("idle");
    signals.length = 0;
    return s.close({
      signal: (pid, name) => {
        signals.push([pid, name]);
        if (signals.length === turn) say("busy");
      },
    });
  };

  assert.equal(await closeWith(1), "working");
  assert.deepEqual(signals, [[first.pid, "SIGTERM"]]);
  assert.equal(await closeWith(2), "working");
  assert.deepEqual(signals, [
    [first.pid, "SIGTERM"],
    [claude.pid, "SIGTERM"],
  ]);
  assert.ok(s.isUp(claude));
  assert.ok(existsSync(s.wt));
});

test("a Claude that takes long to end is still ended", async (context) => {
  const s = setup(context);
  const claude = await s.start(s.wt, {
    stubborn: true,
    as: "claude",
    command: "claude",
  });
  const file = { pid: claude.pid, cwd: s.wt, status: "idle" };
  s.writeSession("1.json", file);

  const result = await s.close({
    times: STUBBORN,
    signal: (pid, name) => {
      // NOTE: it takes its file away first.
      s.writeSession("1.json", { ...file, pid: 0 });
      process.kill(pid, name);
    },
  });

  assert.equal(result, null);
  assert.equal(s.isUp(claude), false);
});

test("previews what git ignores and nobody else has", async (context) => {
  const s = setup(context);
  const names = [".env*", "notes/", "same/", "data/", "node_modules/"];
  ignore(s, ...names, "dist/", ".next/", "*.log", ".cache/", "part*");
  const write = (root, path, text = path) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write(s.main, ".env", "A=1");
  write(s.wt, ".env", "A=1");
  write(s.main, ".env.local", "A=1");
  write(s.wt, ".env.local", "A=2");
  write(s.wt, "notes/ñ/idea 1.md");
  write(s.wt, "notes/idea.md");
  for (const root of [s.main, s.wt]) write(root, "same/deep/file");
  for (const root of [s.main, s.wt]) write(root, "data/one");
  write(s.wt, "data/two");
  write(s.wt, "node_modules/x/index.js");
  write(s.wt, "dist/a.js");
  write(s.wt, ".next/a.js");
  write(s.wt, ".cache/a");

  assert.deepEqual(await s.preview(), {
    ignored: [".env.local", "data/", "notes/"],
    more: 0,
  });

  for (let index = 0; index < 25; index += 1) write(s.wt, `part${index}`);
  const { ignored, more } = await s.preview();
  assert.equal(ignored.length, 20);
  assert.equal(more, 8);
  assert.ok(existsSync(s.wt));
});

test("without a worktree to delete there is nothing to preview", async (context) => {
  const s = setup(context);
  writeFileSync(join(s.wt, ".env"), "A=1");
  const nothing = { ignored: [], more: 0 };

  assert.equal((await s.preview()).ignored.length, 1);
  s.setTopic({ state: "in-progress" });
  assert.deepEqual(await s.preview(), nothing);
  s.setTopic({ state: "done" });
  assert.equal(await s.close(), null);
  assert.deepEqual(await s.preview(), nothing);
});

test("a preview that git cannot give is an error, not an empty one", async (context) => {
  const s = setup(context);
  const git = s.programs.find("git");
  s.script(
    "git",
    `case "$*" in *--ignored*) exit 1;; esac\nexec "${git}" "$@"`,
  );
  const { find } = s.programs;
  s.programs.find = (name) => (name === "git" ? join(s.bin, name) : find(name));

  await assert.rejects(s.preview());
});

test("if the processes cannot be listed, nothing is touched", async (context) => {
  const s = setup(context);
  const child = await s.start(s.wt);
  s.processes.list = async () => {
    throw new Error("lsof");
  };

  await assert.rejects(s.close());
  await s.untouched(child);
});

test("if they cannot be listed after the signals, it is kept", async (context) => {
  const s = setup(context);
  await s.start(s.wt);

  const result = await s.close({
    signal: (pid, name) => {
      process.kill(pid, name);
      s.processes.list = async () => {
        throw new Error("lsof");
      };
    },
  });

  assert.equal(result, "kept");
  assert.ok(existsSync(s.wt));
});

test("a busy session elsewhere does not matter", async (context) => {
  const s = setup(context);
  const child = await s.start(s.main);
  s.writeSession("1.json", { pid: child.pid, cwd: s.main, status: "busy" });

  assert.equal(await s.close(), null);
  assert.ok(s.isUp(child));
});

test("a branch deleted on GitHub after its merge can be closed", async (context) => {
  const s = setup(context);
  const pushed = s.git(s.wt, "rev-parse", "HEAD");
  s.git(s.main, "update-ref", "-d", "refs/remotes/origin/feat/list");
  const answer = (more = {}) =>
    s.script(
      "gh",
      `echo "$@" > "${s.tmp}/gh.txt"\ncat <<'END'\n${JSON.stringify({
        merged: true,
        head: { ref: "feat/list", sha: pushed },
        ...more,
      })}\nEND`,
    );

  assert.equal(await s.close(), "unpushed");
  answer({ merged: false });
  assert.equal(await s.close(), "unpushed");
  answer({ head: { ref: "feat/other", sha: pushed } });
  assert.equal(await s.close(), "unpushed");
  answer({ head: { ref: "feat/list", sha: "--help" } });
  assert.equal(await s.close(), "unpushed");
  answer();
  s.commit(s.wt, "later.txt");
  assert.equal(await s.close(), "unpushed");
  assert.ok(existsSync(s.wt));

  s.git(s.wt, "reset", "--hard", pushed);
  assert.equal(await s.close(), null);
  assert.equal(
    readFileSync(join(s.tmp, "gh.txt"), "utf8").trim(),
    "api repos/acme/widgets/pulls/8",
  );
  assert.equal(existsSync(s.wt), false);
});

test("if prune ends well without deleting it is kept, with its terminal", async (context) => {
  const s = setup(context);
  writeFileSync(join(s.main, "answer.sh"), "exit 0\n");

  assert.equal(await s.close(), "kept");
  assert.ok(existsSync(s.wt));
  assert.equal(s.cmuxState().workspaces.length, 1);
  assert.equal(s.cmuxCalls("workspace close").length, 0);
});

test("what is written while the processes end is not lost", async (context) => {
  const s = setup(context);
  const child = await s.start(s.wt);

  const result = await s.close({
    signal: (pid, name) => {
      writeFileSync(join(s.wt, "last.txt"), "");
      process.kill(pid, name);
    },
  });

  assert.equal(result, "dirty");
  assert.equal(s.isUp(child), false);
  assert.ok(existsSync(join(s.wt, "last.txt")));
  assert.equal(s.pruned(), null);
});

test("apps and the servers of shared terminals are left alone", async (context) => {
  const s = setup(context);
  const kept = [];
  for (const as of [
    "/Applications/Some App.app/Contents/MacOS/Some App",
    join(process.env.HOME, "Applications/Other.app/Contents/MacOS/Other"),
    "/opt/homebrew/bin/tmux",
    "tmux: server",
    "SCREEN",
    "/usr/local/bin/zellij",
  ]) {
    kept.push(await s.start(s.wt, { as }));
  }
  const mine = await s.start(s.wt, { as: "/usr/local/bin/tmuxinator" });

  assert.equal(await s.close(), null);
  assert.ok(kept.every(s.isUp));
  assert.deepEqual(s.signals, [[mine.pid, "SIGTERM"]]);
});

test("processes of another user and pid 1 get no signal", async (context) => {
  const s = setup(context);
  const other = { ppid: 1, cwd: s.wt, program: "x" };
  s.extra.push(
    { ...other, pid: 1, uid: process.getuid() },
    { ...other, pid: 701, uid: process.getuid() + 1 },
  );

  const signals = [];
  const signal = (...sent) => signals.push(sent);
  assert.equal(await s.close({ signal }), null);
  assert.deepEqual(signals, []);
});

test("one process that does not end keeps the worktree", async (context) => {
  const s = setup(context);
  const child = await s.start(s.wt);

  assert.equal(await s.close({ signal: () => {}, times: STUBBORN }), "kept");
  assert.ok(s.isUp(child));
  assert.ok(existsSync(s.wt));
  assert.equal(s.pruned(), null);
});

test("ends the issue-flow that opened the session, after the session", async (context) => {
  for (const command of [
    FLOW,
    `${FLOW} --free`,
    `bun --config=/x y/bunfig.toml --env-file=/dev/null ${CLI} issue start 7 --resume feat/list`,
    "node /x/_npx/1/node_modules/.bin/issue-flow topics start list",
    `node ${CLI} issue start --free 7 --yes`,
    `node ${CLI} issue start --resume feat/list -y --lang=es 7`,
    `node ${CLI} topics start --free list`,
  ]) {
    const s = setup(context);
    const { claude, flow } = await s.launched({ command });
    const other = await s.start(s.main, { command });

    assert.equal(await s.close(), null, command);
    assert.deepEqual(s.signals, [
      [claude.pid, "SIGTERM"],
      [flow.pid, "SIGTERM"],
    ]);
    assert.ok(s.isUp(other));
    assert.equal(existsSync(s.wt), false);
    assert.deepEqual(s.cmuxState().workspaces, []);
  }
});

test("insists if that issue-flow does not end", async (context) => {
  const s = setup(context);
  const { claude, flow } = await s.launched({ stubborn: true });

  assert.equal(await s.close({ times: STUBBORN }), null);
  assert.deepEqual(s.signals, [
    [claude.pid, "SIGTERM"],
    [flow.pid, "SIGTERM"],
    [flow.pid, "SIGKILL"],
  ]);
});

test("it also ends when it took its lock away itself", async (context) => {
  const s = setup(context);
  const { claude, flow } = await s.launched();
  const signals = [];

  const result = await s.close({
    signal: (pid, name) => {
      signals.push(pid);
      if (pid === claude.pid) s.git(s.main, "worktree", "unlock", s.wt);
      process.kill(pid, name);
    },
  });

  assert.equal(result, null);
  assert.deepEqual(signals, [claude.pid, flow.pid]);
});

test("its command is read again right before the signal", async (context) => {
  const s = setup(context);
  const { claude, flow } = await s.launched();
  const signals = [];
  const { commandOf } = s.processes;

  const result = await s.close({
    signal: (pid, name) => {
      signals.push(pid);
      process.kill(pid, name);
      s.processes.commandOf = async (asked) =>
        asked === flow.pid ? "vim notes.md" : commandOf(asked);
    },
  });

  assert.equal(result, "kept");
  assert.deepEqual(signals, [claude.pid]);
  assert.ok(s.isUp(flow));
  assert.ok(existsSync(s.wt));
});

test("whenever its pid becomes something else, it gets no signal", async (context) => {
  // NOTE: each turn is one more look at the processes since the session was ended.
  for (let turn = 1; turn <= 5; turn += 1) {
    const s = setup(context);
    const { flow } = await s.launched();
    const { list, commandOf } = s.processes;
    let looks = null;
    let isOther = false;
    s.processes.list = async () => {
      if (looks !== null) looks += 1;
      if (looks === turn) isOther = true;
      return list();
    };
    s.processes.commandOf = async (pid) =>
      pid === flow.pid && isOther && s.isUp(flow)
        ? "vim notes.md"
        : commandOf(pid);
    const wrong = [];

    await s.close({
      signal: (pid, name) => {
        looks ??= 0;
        if (pid === flow.pid && isOther) wrong.push(name);
        process.kill(pid, name);
      },
    });

    assert.deepEqual(wrong, [], `look ${turn}`);
  }
});

test("one that ends while it is looked at has ended", async (context) => {
  const s = setup(context);
  const { claude, flow } = await s.launched();
  const { list } = s.processes;
  let last = null;

  const result = await s.close({
    signal: (pid, name) => {
      process.kill(pid, name);
      if (pid !== flow.pid) return;
      // NOTE: once more in the list, and by then without a command.
      s.processes.list = async () => {
        s.processes.list = list;
        return [...(await list()), last];
      };
      s.processes.commandOf = async () => null;
    },
    processes: {
      list: async () => {
        const all = await s.processes.list();
        last = all.find(({ pid }) => pid === flow.pid) ?? last;
        return all;
      },
      commandOf: (pid) => s.processes.commandOf(pid),
      executablesOf: (pids) => s.processes.executablesOf(pids),
    },
  });

  assert.equal(s.isUp(claude), false);
  assert.equal(result, null);
});

test("if someone else locked it meanwhile, it is not ended", async (context) => {
  const s = setup(context);
  const { claude, flow } = await s.launched();
  const signals = [];

  const result = await s.close({
    signal: (pid, name) => {
      signals.push(pid);
      process.kill(pid, name);
      s.git(s.main, "worktree", "unlock", s.wt);
      s.lock(0, "en uso");
    },
  });

  assert.equal(result, "kept");
  assert.deepEqual(signals, [claude.pid]);
  assert.ok(s.isUp(flow));
});

for (const command of [
  "vim issue-flow.md",
  `vim ${CLI} topics start list`,
  `node /x/run.js ${CLI} topics start list`,
  `node --eval=1 ${CLI} topics start list`,
  `node ${CLI} topics list`,
  "node /x/issue-flow topics start list",
  `/bin/zsh -c ${FLOW}`,
]) {
  stops(`a lock whose pid now runs ${command}`, "locked", async (s, child) => {
    s.writeSession("1.json", { pid: child.pid, cwd: s.wt, status: "idle" });
    const other = await s.start(s.main, { command });
    s.lock(other.pid);
  });
}
// NOTE: starts that are not of this topic, which has the issue 7 and the id `list`.
for (const order of [
  "issue start 8",
  "issue start --free 8 --yes",
  "issue start 77",
  "issue start --resume 7 8",
  "issue start --resume 7",
  "issue start 7 8",
  "issue start",
  "topics start other",
  "topics start --free other",
  "topics start 7",
  "issue start list",
]) {
  stops(`a start with «${order}»`, "started", async (s, child) => {
    s.writeSession("1.json", { pid: child.pid, cwd: s.wt, status: "idle" });
    const other = await s.start(s.main, { command: `node ${CLI} ${order}` });
    s.lock(other.pid);
  });
}
stops("a Claude that runs in another folder", "started", async (s) => {
  const other = await s.start(s.main, { command: "claude --continue" });
  s.lock(0, `claude session list (pid ${other.pid})`);
});
test("a start outside the panel is not told as a lock set by hand", () => {
  assert.match(messages.close.started, /fuera del panel/);
  assert.doesNotMatch(messages.close.started, /a mano/);
});
stops("a lock of issue-flow without its pid at the end", "locked", (s) =>
  s.lock(0, "claude session issue-flow"),
);
stops("a lock that only looks like one of a session", "locked", (s, child) =>
  s.lock(0, `claude session issue-flow 99999999 no tocar ${child.pid}`),
);
stops("a lock that a person wrote about a session", "locked", (s) =>
  s.lock(0, "claude session de Ana 99999999"),
);
stops("a lock of a session with only a number", "locked", (s) =>
  s.lock(0, "claude session 99999999"),
);
stops("a lock of another program that runs", "locked", async (s) => {
  const other = await s.start(s.main, { command: FLOW });
  s.lock(0, `claude session agent ${other.pid}`);
});
stops("a lock of an ancestor of the panel", "started", async (s) => {
  const { flow } = await s.launched();
  const { list } = s.processes;
  s.processes.list = async () =>
    (await list()).map((one) =>
      one.pid === process.pid ? { ...one, ppid: flow.pid } : one,
    );
});
stops("a lock of a process of another user", "started", async (s) => {
  const { flow } = await s.launched();
  const { list } = s.processes;
  s.processes.list = async () =>
    (await list()).map((one) =>
      one.pid === flow.pid ? { ...one, uid: one.uid + 1 } : one,
    );
});
stops("an issue-flow whose session does not show yet", "working", async (s) => {
  const flow = await s.start(s.main, { command: FLOW });
  s.lock(flow.pid);
});

test("a lock whose process is gone is taken away", async (context) => {
  const s = setup(context);
  const gone = await s.start(s.main, { command: FLOW });
  s.lock(gone.pid);
  gone.kill("SIGKILL");
  await once(gone, "exit");

  assert.equal(await s.close(), null);
  assert.deepEqual(s.signals, []);
  assert.equal(existsSync(s.wt), false);
});

test("what runs in the terminal keeps it open: busy", async (context) => {
  const s = setup(context);
  s.setCmux({ workspaces: [s.terminal()], running: true });

  assert.equal(await s.close(), "busy");
  assert.equal(existsSync(s.wt), false);
  assert.equal(s.cmuxState().workspaces.length, 1);

  // NOTE: once it is free, closing again ends the work.
  s.setCmux({ workspaces: [s.terminal()], running: false });
  assert.equal(await s.close(), null);
  assert.deepEqual(s.cmuxState().workspaces, []);
});

test("a terminal that closed late is closed, and one without answer is busy", async (context) => {
  const s = setup(context);
  s.setCmux({ workspaces: [s.terminal()], mode: "slow-close" });
  assert.equal(await s.close(), null);

  s.setReading({
    workspaces: [{ ref: "workspace:1", title: "list", cwd: s.main }],
  });
  s.setCmux({ silent: true });
  assert.equal(await s.close({ times: SILENT }), "busy");
});

test("closes every terminal of the topic and none renamed", async (context) => {
  const s = setup(context);
  const renamed = s.terminal({ ref: "workspace:3", title: "mío" });
  s.setCmux({
    workspaces: [
      s.terminal(),
      s.terminal({ ref: "workspace:2", window: "W2", current_directory: s.wt }),
      renamed,
      s.terminal({ ref: "workspace:4", current_directory: "/elsewhere" }),
    ],
  });

  assert.equal(await s.close(), null);
  assert.deepEqual(
    s.cmuxState().workspaces.map(({ ref }) => ref),
    ["workspace:3", "workspace:4"],
  );
});

test("the terminal of a topic worked in another repo is found where it opened", async (context) => {
  const s = setup(context);
  s.setTopic({ repo: "acme/api", prs: [] });
  s.setReading({
    worktrees: {
      "acme/widgets": { path: s.main, worktrees: [] },
      "acme/api": { path: join(s.tmp, "api"), worktrees: [] },
    },
  });

  assert.equal(await s.close(), null);
  assert.deepEqual(s.cmuxState().workspaces, []);
});

test("two at once close it once, with the same result", async (context) => {
  const s = setup(context);
  let reads = 0;
  const read = async () => {
    reads += 1;
    return s.read();
  };

  assert.deepEqual(await Promise.all([s.close({ read }), s.close({ read })]), [
    null,
    null,
  ]);
  assert.equal(reads, 1);
});

test("an id that is not a slug throws", async (context) => {
  const s = setup(context);
  const [card] = buildBoard(await s.read()).cards;

  for (const id of ["a b", "a;b", "-list"]) {
    await assert.rejects(
      closeTopic({ ...card, id }, { read: () => assert.fail() }),
    );
  }
});

test("never the main checkout, even if the data says it is a worktree", async (context) => {
  const s = setup(context);
  const link = join(s.tmp, "link");
  symlinkSync(s.main, link);
  const child = await s.start(s.main);

  for (const path of [s.main, link, s.tmp, join(s.wt, "..")]) {
    const worktrees = [{ path, branch: "feat/list", lock: null }];
    s.setReading({
      worktrees: { "acme/widgets": { path: s.main, worktrees } },
    });
    assert.equal(await s.close(), "kept", path);
  }
  await s.untouched(child);
});

test("the worktree of a branch that stays is not of the topic: only its terminal closes", async (context) => {
  const s = setup(context);
  s.git(s.main, "switch", "-c", "other");
  s.git(s.main, "worktree", "remove", "--force", s.wt);
  s.git(s.main, "worktree", "add", s.wt, "main");
  s.git(s.main, "remote", "set-head", "origin", "main");
  s.setTopic({
    prs: [
      pr({
        state: "MERGED",
        mergedAt: "2027-01-10T09:00:00Z",
        branch: "main",
      }),
    ],
  });
  const child = await s.start(s.wt);

  assert.equal(await s.close(), null);
  assert.ok(existsSync(s.wt));
  assert.ok(s.isUp(child));
  assert.deepEqual(s.signals, []);
  assert.equal(s.pruned(), null);
});

test("a worktree named by a link is the one it leads to", async (context) => {
  const s = setup(context, { folder: "ñandú/wt list" });
  const link = join(s.tmp, "link");
  symlinkSync(s.wt, link);
  s.setReading({
    worktrees: {
      "acme/widgets": {
        path: s.main,
        worktrees: [{ path: link, branch: "feat/list", lock: null }],
      },
    },
  });

  assert.equal(await s.close(), null);
  assert.equal(existsSync(s.wt), false);
});

test("a topic already closed is closed, and with old data it cannot tell", async (context) => {
  const s = setup(context);
  assert.equal(await s.close(), null);
  assert.equal(await s.close(), null);

  const fresh = await s.read();
  fresh.repos[0].dataVersion = 2;
  assert.equal(await s.close({ read: async () => fresh }), "kept");
});
