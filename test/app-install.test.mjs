// Tests of `topics-board app`, with a false build and a temporary home: nothing is
// downloaded and the real ~/Applications is never touched.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installApp, removeApp } from "../dist/app-install.js";
import { buildEnvironment } from "../dist/app-build.js";

const OURS = "com.ramon-sg.topics-board";

function bundle(app, id, mark) {
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  writeFileSync(
    join(app, "Contents", "Info.plist"),
    `<?xml version="1.0"?>\n<plist version="1.0"><dict>
    <key>CFBundleName</key>\n    <string>x</string>
    <key>CFBundleIdentifier</key>\n    <string>${id}</string>
    </dict></plist>\n`,
  );
  writeFileSync(join(app, "mark"), mark);
}

function mac(context, changes = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "topics-board-inst-")));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const said = [];
  const built = [];
  const tools = {
    env: { HOME: home },
    platform: "darwin",
    release: "25.6.0",
    arch: async () => "arm64",
    freeBytes: () => 50_000_000_000,
    isOnline: async () => true,
    programs: async () => [],
    build: async ({ folder }) => {
      built.push(folder);
      const app = join(folder, "out", "Topics Board.app");
      bundle(app, OURS, "new");
      return { app };
    },
    isSigned: async () => true,
    rename: renameSync,
    say: (line) => said.push(line),
    ...changes,
  };
  const app = join(home, "Applications", "Topics Board.app");
  const cache = join(home, ".cache", "topics-board", "app");
  return {
    home,
    tools,
    said,
    built,
    app,
    cache,
    mark: () => readFileSync(join(app, "mark"), "utf8"),
    left: () => (existsSync(cache) ? readdirSync(cache) : []),
    text: () => said.join("\n"),
  };
}

describe("app install", () => {
  test("leaves the app in its place and nothing else", async (context) => {
    const s = mac(context);

    assert.equal(await installApp(s.tools), 0);
    assert.equal(s.mark(), "new");
    assert.deepEqual(s.left(), []);
    assert.deepEqual(readdirSync(join(s.home, "Applications")), [
      "Topics Board.app",
    ]);
    assert.match(s.text(), /~\/Applications\/Topics Board\.app/);
  });

  test("replaces an older one of ours", async (context) => {
    const s = mac(context);
    bundle(s.app, OURS, "old");

    assert.equal(await installApp(s.tools), 0);
    assert.equal(s.mark(), "new");
    assert.deepEqual(s.left(), []);
  });

  for (const [what, changes, says] of [
    ["another system", { platform: "linux" }, /solo .*Mac/],
    ["an old macOS", { release: "20.6.0" }, /macOS 1\d/],
    ["an unknown processor", { arch: async () => null }, /procesador/],
    ["no space", { freeBytes: () => 1_000_000 }, /espacio/],
    ["no network", { isOnline: async () => false }, /conexión/],
  ]) {
    test(`with ${what} it says so before building`, async (context) => {
      const s = mac(context, changes);

      assert.equal(await installApp(s.tools), 1);
      assert.match(s.text(), says);
      assert.deepEqual(s.built, []);
      assert.ok(!existsSync(s.app));
    });
  }

  for (const [what, put] of [
    ["another app", (app) => bundle(app, "com.ejemplo.otra", "other")],
    [
      "one that cannot be read",
      (app) => {
        mkdirSync(join(app, "Contents"), { recursive: true });
        writeFileSync(join(app, "Contents", "Info.plist"), "bplist00");
        writeFileSync(join(app, "mark"), "other");
      },
    ],
    [
      "a link to one of ours",
      (app) => {
        bundle(`${app}-real`, OURS, "other");
        symlinkSync(`${app}-real`, app);
      },
    ],
  ]) {
    test(`does not touch ${what} with that name`, async (context) => {
      const s = mac(context);
      put(s.app);

      assert.equal(await installApp(s.tools), 1);
      assert.equal(await removeApp(s.tools), 1);
      assert.equal(s.mark(), "other");
      assert.deepEqual(s.built, []);
      assert.match(s.text(), /otra app/);
    });
  }

  test("with ours open it asks to quit it", async (context) => {
    let isOpen = true;
    const s = mac(context, {
      programs: async () =>
        isOpen ? [join(s.app, "Contents", "MacOS", "Topics Board")] : [],
    });
    bundle(s.app, OURS, "old");

    assert.equal(await installApp(s.tools), 1);
    assert.equal(await removeApp(s.tools), 1);
    assert.equal(s.mark(), "old");
    assert.match(s.text(), /[Cc]iérrala/);
    isOpen = false;
    assert.equal(await installApp(s.tools), 0);
  });

  test("one opened while it was built is not replaced", async (context) => {
    let isOpen = false;
    const s = mac(context, {
      programs: async () => (isOpen ? [join(s.app, "Contents", "x")] : []),
    });
    bundle(s.app, OURS, "old");
    const { build } = s.tools;
    s.tools.build = async (job) => {
      isOpen = true;
      return build(job);
    };

    assert.equal(await installApp(s.tools), 1);
    assert.equal(s.mark(), "old");
    assert.deepEqual(s.left(), []);
  });

  for (const [what, changes, says] of [
    [
      "a build that fails",
      { build: async () => ({ problem: "No se pudo bajar Electron." }) },
      /No se pudo bajar Electron/,
    ],
    [
      "a build that throws",
      {
        build: async () => {
          throw new Error("EIO");
        },
      },
      /EIO/,
    ],
    [
      "another bundle id",
      {
        build: async ({ folder }) => {
          const app = join(folder, "Topics Board.app");
          bundle(app, "com.electron.x", "new");
          return { app };
        },
      },
      /no quedó bien/,
    ],
    ["a bad signature", { isSigned: async () => false }, /no quedó bien/],
    [
      "a place that cannot be written",
      {
        rename: (from, to) => {
          if (readFileSync(join(from, "mark"), "utf8") === "new") {
            throw new Error("EXDEV");
          }
          renameSync(from, to);
        },
      },
      /EXDEV/,
    ],
  ]) {
    test(`after ${what} the older one is as it was`, async (context) => {
      const s = mac(context, changes);
      bundle(s.app, OURS, "old");

      assert.equal(await installApp(s.tools), 1);
      assert.equal(s.mark(), "old");
      assert.deepEqual(s.left(), []);
      assert.match(s.text(), says);
    });
  }

  test("if the older one cannot be put back, it is kept and told", async (context) => {
    let moves = 0;
    const s = mac(context, {
      rename: (from, to) => {
        moves += 1;
        if (moves > 1) throw new Error("EIO");
        renameSync(from, to);
      },
    });
    bundle(s.app, OURS, "old");

    assert.equal(await installApp(s.tools), 1);
    const [kept] = s.left();
    assert.match(s.text(), new RegExp(kept));
    const before = join(s.cache, kept, "before.app");
    assert.equal(readFileSync(join(before, "mark"), "utf8"), "old");
  });

  test("deletes what an interrupted build left, not what is recent nor an app kept aside", async (context) => {
    const s = mac(context);
    const old = new Date(Date.now() - 86_400_000);
    for (const name of ["build-old", "build-new", "build-kept"]) {
      mkdirSync(join(s.cache, name), { recursive: true });
    }
    bundle(join(s.cache, "build-kept", "before.app"), OURS, "old");
    utimesSync(join(s.cache, "build-old"), old, old);
    utimesSync(join(s.cache, "build-kept"), old, old);

    assert.equal(await installApp(s.tools), 0);
    assert.deepEqual(s.left().sort(), ["build-kept", "build-new"]);
  });
});

describe("app remove", () => {
  test("deletes the app and its folder, and nothing beside them", async (context) => {
    const s = mac(context);
    bundle(s.app, OURS, "old");
    const support = join(s.home, "Library", "Application Support");
    mkdirSync(join(support, OURS), { recursive: true });
    mkdirSync(join(support, "Otra"));
    bundle(join(s.home, "Applications", "Otra.app"), "com.ejemplo.otra", "x");

    assert.equal(await removeApp(s.tools), 0);
    assert.deepEqual(readdirSync(join(s.home, "Applications")), ["Otra.app"]);
    assert.deepEqual(readdirSync(support), ["Otra"]);
    assert.deepEqual(s.left(), []);
  });

  test("without it there is nothing to do", async (context) => {
    const s = mac(context);

    assert.equal(await removeApp(s.tools), 0);
    assert.match(s.text(), /No está instalada/);
  });
});

test("the build does not get what could change where it downloads from", () => {
  const env = buildEnvironment({
    HOME: "/home/ana",
    PATH: "/bin",
    ELECTRON_MIRROR: "https://ejemplo.com/",
    electron_use_remote_checksums: "1",
    npm_config_electron_mirror: "https://ejemplo.com/",
    NPM_CONFIG_REGISTRY: "https://ejemplo.com/",
    npm_package_config_electron_mirror: "https://ejemplo.com/",
    DEBUG: "*",
    HTTPS_PROXY: "http://proxy.ejemplo.com:8080",
  });

  assert.deepEqual(env, {
    HOME: "/home/ana",
    PATH: "/bin",
    HTTPS_PROXY: "http://proxy.ejemplo.com:8080",
    ELECTRON_GET_USE_PROXY: "1",
  });
});
