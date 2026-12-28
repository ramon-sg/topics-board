// Tests of `findProgram`, with made-up programs in temporary folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative } from "node:path";
import { findProgram, knownFolders } from "../dist/programs.js";

function sandbox(context) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "topics-board-bin-")));
  context.after(() => rmSync(tmp, { recursive: true, force: true }));
  const home = join(tmp, "home");
  mkdirSync(home);
  return {
    tmp,
    home,
    program(folder, name, mode = 0o755) {
      const dir = join(tmp, folder);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, name), "#!/bin/sh\n", { mode });
      return join(dir, name);
    },
    env: (...folders) => ({ HOME: home, PATH: folders.join(delimiter) }),
  };
}

test("skips the cmux session shim that comes first in PATH", (context) => {
  const s = sandbox(context);
  const shim = "home/.cmuxterm/cmux-cli-shims/x";
  s.program(shim, "claude");
  const real = s.program("bin", "claude");

  const found = findProgram(
    "claude",
    s.env(join(s.tmp, shim), join(s.tmp, "bin")),
  );

  assert.equal(found, real);
});

test("skips what is not executable, folders and relative entries", (context) => {
  const s = sandbox(context);
  s.program("plain", "tb-tool", 0o644);
  mkdirSync(join(s.tmp, "folder", "tb-tool"), { recursive: true });
  s.program("near", "tb-tool");
  const real = s.program("bin", "tb-tool");
  const near = relative(process.cwd(), join(s.tmp, "near"));

  const found = findProgram(
    "tb-tool",
    s.env(
      "",
      ".",
      near,
      join(s.tmp, "plain"),
      join(s.tmp, "folder"),
      join(s.tmp, "bin"),
    ),
  );

  assert.equal(found, real);
});

test("gives the path as found, not where its symlinks lead", (context) => {
  const s = sandbox(context);
  const versioned = s.program("versions/1.2.3", "tb-tool");
  const bin = join(s.tmp, "bin");
  mkdirSync(bin);
  symlinkSync(versioned, join(bin, "tb-tool"));

  assert.equal(findProgram("tb-tool", s.env(bin)), join(bin, "tb-tool"));
});

for (const folder of [".local/bin", ".bun/bin"]) {
  test(`looks in ~/${folder} when PATH does not have it`, (context) => {
    const s = sandbox(context);
    const real = s.program(`home/${folder}`, "tb-tool");

    assert.equal(findProgram("tb-tool", s.env()), real);
    assert.equal(findProgram("tb-tool", { HOME: s.home }), real);
  });
}

for (const manager of ["share/mise", "home/.asdf"]) {
  const install = `${manager}/installs/node/24.1.0/bin`;

  test(`gives the shim of ${manager} instead of its versioned folder`, (context) => {
    const s = sandbox(context);
    s.program(install, "tb-tool");
    const shim = s.program(`${manager}/shims`, "tb-tool");
    s.program("bin", "tb-tool");

    const found = findProgram(
      "tb-tool",
      s.env(join(s.tmp, install), join(s.tmp, "bin")),
    );

    assert.equal(found, shim);
  });

  test(`without a shim of ${manager} that runs, keeps looking`, (context) => {
    const s = sandbox(context);
    s.program(install, "tb-tool");
    s.program(`${manager}/shims`, "tb-tool", 0o644);
    const real = s.program("bin", "tb-tool");

    const found = findProgram(
      "tb-tool",
      s.env(join(s.tmp, install), join(s.tmp, "bin")),
    );

    assert.equal(found, real);
  });
}

test("looks in the well-known places before a versioned folder", (context) => {
  const s = sandbox(context);
  const install = "share/mise/installs/node/24.1.0/bin";
  s.program(install, "tb-tool");
  const real = s.program("home/.local/bin", "tb-tool");

  assert.equal(findProgram("tb-tool", s.env(join(s.tmp, install))), real);
});

test("gives the first versioned path when there is nothing else", (context) => {
  const s = sandbox(context);
  const first = s.program("share/mise/installs/node/24.1.0/bin", "tb-tool");
  s.program("share/mise/installs/node/22.0.0/bin", "tb-tool");

  const found = findProgram(
    "tb-tool",
    s.env(dirname(first), join(s.tmp, "share/mise/installs/node/22.0.0/bin")),
  );

  assert.equal(found, first);
});

for (const [name, ending] of [
  ["MISE_DATA_DIR", ""],
  ["MISE_DATA_DIR", "/"],
  ["ASDF_DATA_DIR", "/../data//"],
]) {
  test(`knows a data folder with another name by ${name}, written with «${ending}» at its end`, (context) => {
    const s = sandbox(context);
    const install = "data/installs/node/24.1.0/bin";
    s.program(install, "tb-tool");
    const shim = s.program("data/shims", "tb-tool");

    const found = findProgram("tb-tool", {
      ...s.env(join(s.tmp, install)),
      [name]: `${join(s.tmp, "data")}${ending}`,
    });

    assert.equal(found, shim);
  });
}

test("is null when there is none", (context) => {
  const s = sandbox(context);

  assert.equal(findProgram("tb-no-such-tool", s.env(s.tmp)), null);
});

test("the well-known folders, with cmux's own only for cmux", () => {
  const usual = [
    "/opt/homebrew/bin",
    "/home/ana/.local/bin",
    "/home/ana/.bun/bin",
    "/usr/local/bin",
  ];

  assert.deepEqual(knownFolders("claude", { HOME: "/home/ana" }), usual);
  assert.deepEqual(knownFolders("cmux", { HOME: "/home/ana" }), [
    ...usual,
    "/Applications/cmux.app/Contents/Resources/bin",
  ]);
});
