// Tests of `closeTopic`, with real git in temporary folders. The processes it sees and
// signals are only those each test starts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { buildBoard } from "../dist/board.js";
import { closeTopic } from "../dist/close.js";
import { readCheckout } from "../dist/worktrees.js";
import { config, input, mac, pr, SILENT, TIMES, topic } from "./fake-mac.mjs";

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
  const start = async (cwd, { stubborn = false, as = program } = {}) => {
    const code = `${stubborn ? 'process.on("SIGTERM", () => {});' : ""}
      setInterval(() => {}, 1000); console.log("ready");`;
    const child = spawn(process.execPath, ["-e", code], {
      cwd,
      stdio: ["ignore", "pipe", "ignore"],
    });
    children.push({ child, cwd, program: as });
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
      children.some(({ child }) => child.pid === pid && isUp(child))
        ? "node /x/issue-flow/bundle/cli.js topics start list"
        : null,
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

  return {
    ...s,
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
  s.git(
    s.main,
    "worktree",
    "lock",
    "--reason",
    `claude session issue-flow ${claude.pid}`,
    s.wt,
  );

  assert.equal(await s.close(), null);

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

  assert.equal(await s.close({ signal: () => {} }), "kept");
  assert.ok(s.isUp(child));
  assert.ok(existsSync(s.wt));
  assert.equal(s.pruned(), null);
});

test("a lock whose issue-flow is still there is not taken away", async (context) => {
  const s = setup(context);
  const owner = await s.start(s.main);
  const lock = (pid) =>
    s.git(
      s.main,
      "worktree",
      "lock",
      "--reason",
      `claude session issue-flow ${pid}`,
      s.wt,
    );
  lock(owner.pid);

  assert.equal(await s.close(), "kept");
  assert.ok(s.isUp(owner));
  assert.ok(existsSync(s.wt));
  assert.deepEqual(s.signals, []);

  owner.kill("SIGKILL");
  await once(owner, "exit");
  assert.equal(await s.close(), null);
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
