// Tests of the app that opens with the panel. No test opens the real one: `open` is false.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openApp } from "../dist/app-open.js";
import { mac } from "./fake-mac.mjs";

function setup(context, { isInstalled = true, settings = {}, code = 0 } = {}) {
  const s = mac(context);
  const home = join(s.tmp, "home");
  const app = join(home, "Applications", "Topics Board.app");
  const log = join(s.tmp, "opened");
  if (isInstalled) {
    mkdirSync(join(app, "Contents"), { recursive: true });
    writeFileSync(
      join(app, "Contents", "Info.plist"),
      "<key>CFBundleIdentifier</key><string>com.ramon-sg.topics-board</string>",
    );
  }
  const folder = join(home, ".config", "agent-kitchen");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "board.json"), JSON.stringify(settings));
  s.script("open", `echo "$@" > "${log}"; exit ${code}`);
  const said = [];
  const programs = {
    ...s.programs,
    find: (name) => (name === "open" ? join(s.bin, name) : null),
  };
  const run = async (platform = "darwin") => {
    await openApp({
      env: { HOME: home },
      programs,
      platform,
      say: (line) => said.push(line),
    });
    return {
      said: said.join("\n"),
      opened: existsSync(log) ? readFileSync(log, "utf8").trim() : null,
    };
  };
  return { app, run };
}

test("the installed app is opened", async (context) => {
  const { app, run } = setup(context);
  const { said, opened } = await run();
  assert.equal(opened, app);
  assert.match(said, /--no-app/u);
});

test("without the app it says how to install it", async (context) => {
  const { said, opened } = await setup(context, { isInstalled: false }).run();
  assert.equal(opened, null);
  assert.match(said, /topics-board app install/u);
});

test("the settings may say no, and only a Mac has it", async (context) => {
  const off = await setup(context, { settings: { app: false } }).run();
  assert.deepEqual(off, { said: "", opened: null });
  const other = await setup(context).run("linux");
  assert.deepEqual(other, { said: "", opened: null });
});

test("an app that does not open is told", async (context) => {
  assert.match((await setup(context, { code: 1 }).run()).said, /Spotlight/u);
});
