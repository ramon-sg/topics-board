// Tests of what the Mac app decides by itself, without Electron.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { externalTarget, isOwnUrl, isStart } from "../dist/app/links.js";
import { offlinePage } from "../dist/app/offline.js";
import { placeOf, savedPlace } from "../dist/app/place.js";
import { startService } from "../dist/app/service.js";
import { Watch } from "../dist/app/watch.js";
import { LABEL } from "../dist/launch-agent.js";

const PORT = 4999;

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

describe("isOwnUrl", () => {
  for (const url of [
    "http://127.0.0.1:4999",
    "http://127.0.0.1:4999/",
    "http://127.0.0.1:4999/api/board?x=1#y",
  ]) {
    test(`takes ${url}`, () => assert.equal(isOwnUrl(url, PORT), true));
  }

  for (const url of [
    "http://127.0.0.1:5000/",
    "http://127.0.0.1/",
    "http://127.0.0.1.ejemplo.com:4999/",
    "http://127.0.0.1:4999@ejemplo.com/",
    "http://ana@127.0.0.1:4999/",
    "http://localhost:4999/",
    "https://127.0.0.1:4999/",
    "file:///etc/hosts",
    "blob:http://127.0.0.1:4999/x",
    "no es una dirección",
    "",
  ]) {
    test(`refuses «${url}»`, () => assert.equal(isOwnUrl(url, PORT), false));
  }
});

describe("externalTarget", () => {
  test("Claude's sessions go to its app", () => {
    const url = "https://claude.ai/code/session_abc123";

    assert.deepEqual(externalTarget(url), { opens: "claude", url });
  });

  for (const url of [
    "https://github.com/acme/widgets/pull/3",
    "https://claude.ai/",
    "https://claude.ai/codec",
    "https://claude.ai.ejemplo.com/code/session_abc123",
  ]) {
    test(`${url} goes to the browser`, () => {
      assert.deepEqual(externalTarget(url), { opens: "browser", url });
    });
  }

  for (const url of [
    "file:///etc/hosts",
    "javascript:alert(1)",
    "http://github.com/acme/widgets",
    "data:text/html,x",
    "claude://claude.ai/new",
    "topics-board-app://start",
    "https://github.com@ejemplo.com/",
    "x",
  ]) {
    test(`ignores ${url}`, () => assert.equal(externalTarget(url), null));
  }
});

test("the panel is only started from the app's own page", () => {
  const start = "topics-board-app://start/";
  const offline = "topics-board-app://offline/?why=down";

  assert.equal(isStart(start, offline), true);
  assert.equal(isStart("topics-board-app://start", offline), true);
  assert.equal(isStart(start, "http://127.0.0.1:4999/"), false);
  assert.equal(isStart(start, "https://ejemplo.com/"), false);
  assert.equal(isStart(start, ""), false);
  assert.equal(isStart(offline, offline), false);
});

describe("placeOf", () => {
  const main = { x: 0, y: 25, width: 1440, height: 875 };
  const side = { x: 1440, y: 0, width: 1920, height: 1080 };

  test("a place that is still there stays", () => {
    const saved = { x: 1500, y: 100, width: 900, height: 700 };

    assert.deepEqual(placeOf(saved, [main, side]), saved);
  });

  test("one on a display that is gone goes back to the main one", () => {
    const saved = { x: 1500, y: 100, width: 900, height: 700 };

    assert.deepEqual(placeOf(saved, [main]), {
      x: 270,
      y: 113,
      width: 900,
      height: 700,
    });
  });

  test("one bigger than the main display fits in it", () => {
    const saved = { x: 5000, y: 5000, width: 3000, height: 2000 };

    assert.deepEqual(placeOf(saved, [main]), main);
  });

  test("one bigger than the display that holds it fits there", () => {
    const wide = { x: 1500, y: 50, width: 3000, height: 700 };
    const tall = { x: 100, y: 60, width: 900, height: 2000 };

    assert.deepEqual(placeOf(wide, [main, side]), {
      ...wide,
      x: 1440,
      width: 1920,
    });
    assert.deepEqual(placeOf(tall, [main, side]), {
      ...tall,
      y: 25,
      height: 875,
    });
  });

  test("the display that holds it is the one with most of it", () => {
    const saved = { x: 1300, y: 25, width: 1700, height: 875 };

    assert.deepEqual(placeOf(saved, [main, side]), saved);
  });

  test("one whose bar cannot be reached goes back", () => {
    const above = { x: 100, y: -600, width: 900, height: 700 };
    const sliver = { x: 1430, y: 100, width: 900, height: 700 };

    assert.notDeepEqual(placeOf(above, [main]), above);
    assert.notDeepEqual(placeOf(sliver, [main]), sliver);
  });

  test("without one it starts in the middle of the main display", () => {
    const { x, y, width, height } = placeOf(null, [main]);

    assert.ok(width >= 390 && height >= 600);
    assert.equal(x, Math.round((main.width - width) / 2));
    assert.equal(y, main.y + Math.round((main.height - height) / 2));
  });

  test("a damaged file counts as none, and never less than the smallest", () => {
    for (const text of ["", "{", "[]", '{"x":1}', '{"x":"1","y":1}', "null"]) {
      assert.equal(savedPlace(text), null, text);
    }

    assert.equal(savedPlace('{"x":0,"y":0,"width":1e999,"height":5}'), null);
    assert.deepEqual(savedPlace('{"x":1,"y":2,"width":10,"height":20}'), {
      x: 1,
      y: 2,
      width: 390,
      height: 600,
    });
  });
});

describe("offlinePage", () => {
  const template = readFileSync(
    new URL("../app/offline.html", import.meta.url),
    "utf8",
  );

  test("says what happens and offers to start it", () => {
    const page = offlinePage(template, { why: "down" });

    assert.match(
      page,
      /href="topics-board-app:\/\/start"[^>]*>\s*Iniciar el panel/,
    );
    assert.doesNotMatch(page, /\{\{|<script/);
  });

  test("without the service it says what to run", () => {
    const page = offlinePage(template, { why: "no-service" });

    assert.match(page, /topics-board on/);
  });

  test("while it starts there is no button", () => {
    const page = offlinePage(template, { why: "starting" });

    assert.doesNotMatch(page, /topics-board-app:\/\/start/);
  });

  test("a text of the settings is shown as text", () => {
    const text = 'En /x/<img src=x onerror=alert(1)>, «port» $& "mal"';
    const page = offlinePage(template, { why: "settings", text });

    assert.doesNotMatch(page, /<img/);
    assert.match(page, /&lt;img src=x onerror=alert\(1\)&gt;, «port» \$&amp;/);
  });
});

function folder(context) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "topics-board-app-")));
  context.after(() => rmSync(tmp, { recursive: true, force: true }));
  return tmp;
}

describe("startService", () => {
  function fake(context, { installed, code }) {
    const home = folder(context);
    const log = join(home, "log");
    const launchctl = join(home, "launchctl");
    const support = join(home, "Library", "Application Support");
    const plist = join(support, "topics-board.plist");
    writeFileSync(
      launchctl,
      `#!/bin/sh\necho "$@" >> "${log}"\nexit ${code}\n`,
    );
    chmodSync(launchctl, 0o755);
    if (installed) {
      mkdirSync(dirname(plist), { recursive: true });
      writeFileSync(plist, "");
    }
    return { home, uid: 501, launchctl, log, plist };
  }

  test("starts the one `on` leaves", async (context) => {
    const mac = fake(context, { installed: true, code: 0 });

    assert.equal(await startService(mac), "starting");
    assert.equal(readFileSync(mac.log, "utf8"), `kickstart gui/501/${LABEL}\n`);
  });

  test("without it nothing is run", async (context) => {
    const mac = fake(context, { installed: false, code: 0 });

    assert.equal(await startService(mac), "no-service");
    assert.throws(() => readFileSync(mac.log));
  });

  test("tells when it could not", async (context) => {
    const mac = fake(context, { installed: true, code: 113 });

    assert.equal(await startService(mac), "failed");
    // NOTE: launchd forgets it with each session, so it is loaded again.
    assert.equal(
      readFileSync(mac.log, "utf8"),
      `kickstart gui/501/${LABEL}\nbootstrap gui/501 ${mac.plist}\n`,
    );
  });
});

const EVENTS = "/api/events?quiet=1";

// A false panel that counts what it is asked.
async function panel(context, port = 0) {
  const asked = [];
  const streams = new Set();
  const state = {
    health: '{"ok":true,"name":"topics-board","version":"0.1.0"}',
    events: 200,
  };
  const server = createServer((request, response) => {
    asked.push(request.url);
    if (request.url === "/api/health") response.end(state.health);
    else if (request.url === EVENTS && state.events === 200) {
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
      });
      response.write("retry: 3000\n\n");
      streams.add(response);
      response.on("close", () => streams.delete(response));
    } else response.writeHead(state.events).end("{}");
  });
  const stop = () => {
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  };
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  context.after(stop);
  return {
    asked,
    state,
    stop,
    port: server.address().port,
    async listened() {
      for (let turn = 0; streams.size === 0; turn += 1) {
        assert.ok(turn < 300, "nobody listened");
        await pause(10);
      }
    },
    write(text) {
      for (const one of streams) one.write(text);
    },
    cut() {
      for (const one of streams) one.destroy();
    },
  };
}

const board = (...sections) => {
  const cards = sections.map((section) => ({ section, mainRepo: "acme/a" }));
  const names = ["acme/a", "acme/b"];
  return `event: board\ndata: ${JSON.stringify({ cards, names })}\n\n`;
};

const TIMES = { retryMs: 20, askMs: 500, silenceMs: 1000, busyMs: 50 };

function watch(context, port, times = {}) {
  const events = [];
  const watched = new Watch(
    port,
    {
      up: (at) => events.push(["up", at]),
      down: ({ why }) => {
        if (events.at(-1)?.[1] !== why) events.push(["down", why]);
      },
      waiting: (all) =>
        events.push(["waiting", all.map(({ count }) => count).join()]),
    },
    { ...TIMES, ...times },
  );
  watched.start();
  context.after(() => watched.stop());
  return {
    events,
    watched,
    async until(...wanted) {
      const text = JSON.stringify(wanted);
      for (let turn = 0; turn < 300; turn += 1) {
        if (events.some((event) => JSON.stringify(event) === text)) return;
        await pause(10);
      }
      assert.fail(`${text} never came: ${JSON.stringify(events)}`);
    },
  };
}

describe("Watch", () => {
  test("counts what waits, live, and never asks for a read of GitHub", async (context) => {
    const server = await panel(context);
    const seen = watch(context, () => server.port);
    await seen.until("up", server.port);
    await server.listened();

    const text = board("yours", "working", "yours", "done");
    server.write(text.slice(0, 40));
    await pause(20);
    server.write(`${text.slice(40)}:\n\nevent: beat\ndata: {}\n\n`);
    await seen.until("waiting", "2,0");
    server.write(board("working"));
    await seen.until("waiting", "0,0");

    assert.deepEqual(server.asked, ["/api/health", EVENTS]);
  });

  test("a board it does not understand changes nothing", async (context) => {
    const server = await panel(context);
    const seen = watch(context, () => server.port);
    await server.listened();
    server.write('event: board\ndata: {"cards":3}\n\n');
    server.write("event: board\ndata: {\n\n");
    server.write(board("yours"));
    await seen.until("waiting", "1,0");

    assert.equal(seen.events.length, 2);
  });

  test("tells that it is down, and finds it when it is back", async (context) => {
    const first = await panel(context);
    const seen = watch(context, () => first.port);
    await seen.until("up", first.port);
    await first.stop();
    await seen.until("down", "down");
    seen.events.length = 0;

    await panel(context, first.port);
    await seen.until("up", first.port);
  });

  test("a restart that takes little is not told", async (context) => {
    const first = await panel(context);
    const seen = watch(context, () => first.port, { retryMs: 200 });
    await first.listened();
    await first.stop();
    const second = await panel(context, first.port);
    await second.listened();

    assert.ok(!seen.events.some(([what]) => what === "down"));
  });

  test("a panel that says nothing for long is asked again", async (context) => {
    const server = await panel(context);
    watch(context, () => server.port, { silenceMs: 60 });
    await server.listened();
    await pause(300);

    assert.ok(server.asked.filter((url) => url === "/api/health").length > 1);
  });

  for (const health of [
    "<h1>Hola</h1>",
    '{"ok":true,"version":"0.1.0"}',
    '{"ok":true,"name":"otro","version":"0.1.0"}',
    "null",
  ]) {
    test(`${health} in that port is not the panel`, async (context) => {
      const server = await panel(context);
      server.state.health = health;
      const seen = watch(context, () => server.port);
      await seen.until("down", "other");

      assert.ok(!server.asked.includes(EVENTS));
    });
  }

  test("the count clears when the panel stops letting listen", async (context) => {
    const server = await panel(context);
    const seen = watch(context, () => server.port);
    await server.listened();
    server.write(board("yours"));
    await seen.until("waiting", "1,0");
    server.state.events = 503;
    server.cut();
    await seen.until("waiting", "");
  });

  test("it can be told to look later", async (context) => {
    const server = await panel(context);
    const seen = watch(context, () => server.port);
    await server.listened();
    seen.events.length = 0;
    seen.watched.start(150);
    await pause(60);
    assert.deepEqual(seen.events, []);
    await seen.until("up", server.port);
  });

  test("with too many windows the panel is still there", async (context) => {
    const server = await panel(context);
    server.state.events = 503;
    const seen = watch(context, () => server.port);
    await seen.until("up", server.port);
    await pause(150);
    assert.ok(!seen.events.some(([what]) => what === "down"));
    server.state.events = 200;
    await server.listened();
  });

  test("settings that cannot be read are told, and looked at again", async (context) => {
    const server = await panel(context);
    let isBroken = true;
    const seen = watch(context, () => {
      if (isBroken) throw new Error("En board.json, «port» está mal.");
      return server.port;
    });
    await seen.until("down", "settings");
    isBroken = false;
    await seen.until("up", server.port);
  });
});
