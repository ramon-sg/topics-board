// Tests of `openTerminal` and `listWorkspaces`, with a false cmux and a false `open`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { listWorkspaces } from "../dist/cmux.js";
import { commandLine } from "../dist/shell.js";
import { openTerminal } from "../dist/terminal.js";
import { config, mac, SILENT, TIMES } from "./fake-mac.mjs";

const open = (
  s,
  more = {},
  terminal = "auto",
  { programs = s.programs, times = TIMES } = {},
) =>
  openTerminal(
    {
      cwd: s.tmp,
      argv: ["/bin/echo", "it's"],
      name: "list",
      group: "Tienda",
      ...more,
    },
    config({ terminal }),
    { programs, times },
  );

test("the shell gets back each argument as it was", () => {
  const args = [
    "it's",
    "a b",
    "$HOME",
    "`id`",
    "; exit 1",
    "",
    "-x",
    '"',
    "\\",
    "*",
    "ñ",
    "''",
  ];
  const line = commandLine([
    process.execPath,
    "-e",
    "console.log(JSON.stringify(process.argv.slice(1)))",
    "--",
    ...args,
  ]);

  const said = execFileSync("/bin/sh", ["-c", line], { encoding: "utf8" });
  assert.deepEqual(
    JSON.parse(said).filter((one) => one !== "--"),
    args,
  );
  assert.throws(() => commandLine(["a\nb"]));
  assert.throws(() => commandLine(["a\u001Bb"]));
});

test("cmux gets one quoted command, in the group, without the focus", async (context) => {
  const s = mac(context);

  assert.equal(await open(s), "cmux");
  assert.equal(await open(s, { name: "cart" }), "cmux");

  const [first, second] = s.cmuxCalls("workspace create");
  assert.equal(first.quiet, "1");
  assert.deepEqual(first.args, [
    "workspace",
    "create",
    "--name",
    "list",
    "--cwd",
    s.tmp,
    "--command",
    String.raw`'/bin/echo' 'it'\''s'`,
    "--focus",
    "false",
    "--group",
    "workspace_group:9",
    "--group-placement",
    "end",
  ]);
  assert.equal(second.args[3], "cart");
  assert.equal(s.cmuxCalls("workspace-group create").length, 1);
  assert.deepEqual(s.opened(), []);
});

test("a group title cannot pass for an option, and a loose topic has no group", async (context) => {
  const s = mac(context);

  await open(s, { group: "--cwd\n/etc" });
  await open(s, { group: null });

  const [made] = s.cmuxCalls("workspace-group create");
  assert.equal(made.args[3], "cwd/etc");
  assert.ok(!s.cmuxCalls("workspace create")[1].args.includes("--group"));
});

test("without an answer, auto opens the default terminal and cmux fails", async (context) => {
  const s = mac(context);
  s.setCmux({ silent: true });

  assert.equal(await open(s, {}, "auto", { times: SILENT }), "default");
  assert.equal(s.opened().length, 1);
  await assert.rejects(
    open(s, {}, "cmux", { times: SILENT }),
    /cmux no responde/,
  );
  await assert.rejects(
    open(s, {}, "cmux", { programs: s.programsWithout("cmux") }),
    /cmux/,
  );
  assert.equal(s.opened().length, 1);
  assert.equal(s.cmuxCalls("workspace create").length, 0);
});

test("the default terminal does not ask cmux", async (context) => {
  const s = mac(context);

  assert.equal(await open(s, {}, "default"), "default");
  assert.equal(s.cmuxCalls("ping").length, 0);
});

test("a creation that times out never opens two terminals", async (context) => {
  const s = mac(context);

  s.setCmux({ mode: "created" });
  assert.equal(await open(s), "cmux");
  assert.deepEqual(s.opened(), []);

  s.setCmux({ mode: "silent-after" });
  await assert.rejects(
    open(s, {}, "auto", { times: { ...TIMES, commandMs: 3000 } }),
    (error) => error.maybeOpened === true,
  );
  assert.deepEqual(s.opened(), []);

  // NOTE: one with that name from before is not the new one, which may still come up.
  const old = { ref: "workspace:1", title: "list", window: "W1" };
  s.setCmux({
    mode: "lost",
    workspaces: [{ ...old, current_directory: s.tmp }],
  });
  for (const terminal of ["cmux", "auto"]) {
    await assert.rejects(open(s, {}, terminal), (error) => {
      assert.match(error.message, /Míralo ahí antes/);
      return error.maybeOpened === true;
    });
  }
  assert.deepEqual(s.opened(), []);
});

test("one that cmux rejects opens in the default terminal, or says so", async (context) => {
  const s = mac(context);
  s.setCmux({ mode: "rejected" });

  await assert.rejects(
    open(s, {}, "cmux"),
    (error) => error.maybeOpened === false,
  );
  assert.equal(await open(s), "default");
  assert.equal(s.opened().length, 1);
});

test("only a refusal of cmux that is known opens another terminal", async (context) => {
  const s = mac(context);
  const refusals = [
    "Error: Socket not found at /x/cmux.sock",
    "Error: Failed to connect to socket at /x/cmux.sock (Connection refused)",
    "Error: ERROR: Access denied - only processes started inside cmux can connect",
    "Error: ERROR: Authentication required - send auth <password> first",
    "Error: Unknown command 'workspace'. Run 'cmux --help' for the full command list.",
    "Error: workspace create: unknown flag '--focus'",
    "Error: --focus must be true|false",
    "Error: invalid_params: Missing or invalid cwd",
  ];
  for (const says of refusals) {
    s.setCmux({ mode: "rejected", says });
    assert.equal(await open(s), "default", says);
  }
  assert.equal(s.opened().length, refusals.length);

  for (const says of [
    "",
    "Error: internal_error: could not finish",
    "Error: Socket closed",
    "Error: Broken pipe",
    "Error: Failed to write to socket",
    "Error: invalid_params: Command timed out",
    "Error: could not run 'claude: access denied'",
  ]) {
    s.setCmux({ mode: "rejected", says });
    await assert.rejects(open(s), (error) => error.maybeOpened === true, says);
  }
  assert.equal(s.opened().length, refusals.length);
});

test("a name that is not an id opens nothing", async (context) => {
  const s = mac(context);

  for (const name of ["a b", "a;b", "-x", "", "A", "a\n"]) {
    for (const terminal of ["cmux", "default"]) {
      await assert.rejects(open(s, { name }, terminal));
    }
  }
  assert.deepEqual(s.opened(), []);
  assert.equal(s.cmuxCalls("workspace create").length, 0);
});

test("the file runs in its folder with the PATH of the login shell, and goes away", async (context) => {
  const s = mac(context);
  const home = join(s.tmp, "home");
  const own = join(home, "own bin");
  const work = join(s.tmp, "it's here");
  for (const folder of [own, work]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(own, "claude"), '#!/bin/sh\nprintf "%s|" "$PWD" "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(
    join(home, ".bash_profile"),
    `export PATH="${own}:$PATH"\ncd /\n`,
  );

  await open(
    s,
    { cwd: work, argv: ["/usr/bin/env", "claude", "it's", "$HOME"] },
    "default",
  );

  const [file] = s.opened();
  assert.ok(file.startsWith(join(s.tmp, "cache")));
  assert.equal(statSync(file).mode & 0o777, 0o700);
  assert.equal(statSync(dirname(file)).mode & 0o777, 0o700);

  const ran = spawnSync(file, [], {
    env: { HOME: home, SHELL: "/bin/bash", PATH: "/usr/bin:/bin" },
    encoding: "utf8",
  });
  assert.equal(ran.stdout, `${work}|it's|$HOME|`, ran.stderr);
  assert.equal(existsSync(file), false);
});

test("the file deletes itself even if its folder is gone", async (context) => {
  const s = mac(context);
  await open(s, { cwd: join(s.tmp, "none") }, "default");

  const [file] = s.opened();
  assert.notEqual(spawnSync(file).status, 0);
  assert.equal(existsSync(file), false);
});

test("when open fails it says so and leaves no file", async (context) => {
  const s = mac(context);
  s.script("open", `echo "$1" > "${s.tmp}/tried"; exit 1`);

  await assert.rejects(open(s, {}, "default"), /terminal/);
  const tried = readFileSync(join(s.tmp, "tried"), "utf8").trim();
  assert.equal(existsSync(tried), false);
});

test("a folder that others can write in is not used", async (context) => {
  const s = mac(context);
  mkdirSync(join(s.tmp, "cache"));
  mkdirSync(join(s.tmp, "elsewhere"));
  symlinkSync(join(s.tmp, "elsewhere"), join(s.tmp, "cache", "topics-board"));

  await assert.rejects(open(s, {}, "default"));
  assert.deepEqual(s.opened(), []);
});

test("lists the terminals of every window by their real path", async (context) => {
  const s = mac(context);
  mkdirSync(join(s.tmp, "real"));
  symlinkSync(join(s.tmp, "real"), join(s.tmp, "link"));
  const one = (ref, window, folder) => ({
    ref,
    title: ref,
    window,
    current_directory: join(s.tmp, folder),
  });
  s.setCmux({
    workspaces: [one("workspace:1", "W1", "link"), one("w:2", "W2", "gone")],
  });

  assert.deepEqual(await listWorkspaces(s.programs, TIMES), {
    answered: true,
    workspaces: [
      {
        ref: "workspace:1",
        title: "workspace:1",
        cwd: realpathSync(join(s.tmp, "real")),
      },
      { ref: "w:2", title: "w:2", cwd: join(s.tmp, "gone") },
    ],
  });
});

test("tells no terminals from no answer", async (context) => {
  const s = mac(context);
  const none = { answered: false, workspaces: [] };

  assert.deepEqual(await listWorkspaces(s.programs, TIMES), {
    answered: true,
    workspaces: [],
  });
  s.setCmux({ silent: true });
  assert.deepEqual(await listWorkspaces(s.programs, SILENT), none);
  assert.deepEqual(
    await listWorkspaces(s.programsWithout("cmux"), TIMES),
    none,
  );
});
