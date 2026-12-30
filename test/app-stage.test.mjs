// Tests of what the window of the Mac app shows, with a clock that moves only when told.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Stage } from "../dist/app/stage.js";

const PORT = 4999;
const PANEL = `http://127.0.0.1:${PORT}/`;
const own = (why) => `topics-board-app://offline/?why=${why}`;

/**
 * A window whose pages take as long as the test says, and a panel that is up or not. As the
 * real watcher does, it tells `up` once for each connection and `down` on each try.
 */
function stage({ isUp = false, pageMs = 10, service = "starting" } = {}) {
  let time = 0;
  let last = 0;
  const timers = new Map();
  const after = (ms, run) => {
    last += 1;
    const id = last;
    timers.set(id, { at: time + ms, run });
    return () => timers.delete(id);
  };
  const s = {
    isUp,
    pageMs,
    service,
    // What a page of the panel does once asked for: "opens", "fails" or "hangs".
    page: "opens",
    loads: [],
    launches: 0,
    badge: null,
    shown: null,
    get time() {
      return time;
    },
  };
  let cancelLoad = () => {};
  let cancelTry = () => {};
  const look = (ms) => {
    cancelTry();
    cancelTry = after(ms, () => {
      if (s.isUp) s.stage.up(PORT);
      else {
        s.stage.down({ why: "down" });
        look(2000);
      }
    });
  };
  s.stage = new Stage({
    load: (url) => {
      s.loads.push({ url, at: time });
      cancelLoad();
      const isPanel = url === PANEL;
      if (isPanel && s.page === "hangs") return;
      cancelLoad = after(isPanel ? s.pageMs : 1, () => {
        if (isPanel && (s.page === "fails" || !s.isUp)) {
          s.stage.failed(url);
          return;
        }
        s.shown = url;
        s.stage.navigated(url);
      });
    },
    badge: (count) => (s.badge = count),
    look,
    launch: () => {
      s.launches += 1;
      after(5, () => s.stage.launched(s.service));
    },
    after,
    now: () => time,
  });
  s.pass = (ms) => {
    const end = time + ms;
    for (;;) {
      const [next] = [...timers]
        .filter(([, { at }]) => at <= end)
        .sort(([a, x], [b, y]) => x.at - y.at || a - b);
      if (next === undefined) break;
      timers.delete(next[0]);
      time = Math.max(time, next[1].at);
      next[1].run();
    }
    time = end;
  };
  s.panelLoads = () => s.loads.filter(({ url }) => url === PANEL);
  // The panel ends: its connection is cut and, after some tries, it is told.
  s.stop = () => {
    s.isUp = false;
    look(0);
  };
  // Something else goes wrong, and it is looked for again as always.
  s.trouble = (trouble) => {
    s.stage.down(trouble);
    look(2000);
  };
  look(0);
  return s;
}

test("the button pressed while the panel is loading ends on the panel", () => {
  const s = stage({ pageMs: 1500 });
  s.pass(100);
  assert.equal(s.shown, own("down"));
  s.isUp = true;
  s.pass(2400);
  assert.equal(s.panelLoads().length, 1, "it is on its way");
  assert.equal(s.shown, own("down"));
  s.stage.start();
  s.pass(10_000);

  assert.equal(s.shown, PANEL);
  assert.equal(s.launches, 0, "it was already up");
});

test("starting it goes from the button to the panel", () => {
  const s = stage();
  s.pass(100);
  s.stage.start();
  s.stage.start();
  s.pass(100);
  assert.equal(s.shown, own("starting"));
  assert.equal(s.launches, 1);
  s.isUp = true;
  s.pass(3000);
  assert.equal(s.shown, PANEL);
});

for (const service of ["no-service", "failed"]) {
  test(`${service} stays told, with its button, until the panel answers`, () => {
    const s = stage({ service });
    s.pass(100);
    s.stage.start();
    s.pass(60_000);
    assert.equal(s.shown, own(service));
    s.isUp = true;
    s.pass(3000);
    assert.equal(s.shown, PANEL);
  });
}

test("a start that never ends is told, also if nobody tells anything more", () => {
  const s = stage();
  s.pass(100);
  s.stage.start();
  s.pass(60_000);
  assert.equal(s.shown, own("failed"));
});

test("an answer of launchd that comes late does not hide the panel", () => {
  const s = stage({ service: "failed", isUp: true });
  s.pass(3000);
  s.stage.launched("failed");
  s.pass(3000);
  assert.equal(s.shown, PANEL);
});

test("the same trouble is not loaded again, and the count clears", () => {
  const s = stage({ isUp: true });
  s.pass(100);
  s.stage.navigated(`${PANEL}widgets`);
  s.stage.waiting([{ repo: "acme/widgets", count: 3 }], null);
  assert.equal(s.badge, 3);
  s.stop();
  s.pass(20_000);
  assert.equal(s.badge, 0);
  assert.equal(s.loads.filter(({ url }) => url === own("down")).length, 1);
});

for (const page of ["fails", "hangs"]) {
  test(`a page that ${page} is asked again, each time later`, () => {
    const s = stage({ isUp: true });
    s.page = page;
    s.pass(400_000);
    assert.equal(s.shown, own("down"));
    const gaps = s
      .panelLoads()
      .map(({ at }) => at)
      .map((at, index, all) => at - all[index - 1])
      .slice(1);
    assert.ok(gaps.length >= 4, String(gaps));
    assert.ok(gaps[1] > gaps[0] && gaps[2] > gaps[1], String(gaps));
    assert.ok(Math.max(...gaps) <= 90_000, String(gaps));
    s.page = "opens";
    s.pass(90_000);
    assert.equal(s.shown, PANEL);
  });
}

test("a page that crashes as soon as it opens is not loaded in a loop", () => {
  const s = stage({ isUp: true });
  for (let turn = 0; turn < 600; turn += 1) {
    s.pass(100);
    if (s.shown === PANEL) {
      s.shown = null;
      s.stage.crashed();
    }
  }
  assert.ok(s.panelLoads().length < 10, String(s.panelLoads().length));
});

test("after a good while, a crash is again the first one", () => {
  const s = stage({ isUp: true });
  const waits = [];
  for (let turn = 0; turn < 3; turn += 1) {
    s.pass(120_000);
    assert.equal(s.shown, PANEL);
    s.stage.crashed();
    const { at } = s.panelLoads().at(-1);
    const from = s.time;
    s.pass(30_000);
    assert.notEqual(s.panelLoads().at(-1).at, at);
    waits.push(s.panelLoads().at(-1).at - from);
  }
  assert.equal(new Set(waits).size, 1, String(waits));
});

test("the app's own page is shown again if it crashes, each time later", () => {
  const s = stage();
  s.pass(100);
  const before = s.loads.length;
  for (let turn = 0; turn < 300; turn += 1) {
    if (s.shown !== null) {
      s.shown = null;
      s.stage.crashed();
    }
    s.pass(100);
  }
  const again = s.loads.length - before;
  assert.ok(again >= 2 && again < 10, String(again));
  s.pass(60_000);
  assert.equal(s.shown, own("down"));
});

test("a load that failed for an older address does not count", () => {
  const s = stage({ isUp: true });
  s.pass(100);
  s.stage.failed(own("down"));
  s.stage.failed("http://127.0.0.1:5000/");
  s.pass(60_000);
  assert.equal(s.panelLoads().length, 1);
});

test("from anywhere, once the panel is well the window ends on it", () => {
  const steps = {
    press: (s) => s.stage.start(),
    crash: (s) => s.stage.crashed(),
    fail: (s) => s.stage.failed(s.loads.at(-1)?.url ?? PANEL),
    stop: (s) => s.stop(),
    up: (s) => (s.isUp = true),
    other: (s) => s.trouble({ why: "other" }),
    settings: (s) => s.trouble({ why: "settings", text: "x" }),
    late: (s) => s.stage.launched("failed"),
    slow: (s) => (s.pageMs = 1500),
    hang: (s) => (s.page = "hangs"),
    soon: (s) => s.pass(3),
    later: (s) => s.pass(2100),
  };
  const names = Object.keys(steps);
  let count = 0;
  const walk = (path) => {
    for (const service of ["starting", "no-service"]) {
      const s = stage({ service });
      s.pass(50);
      for (const name of path) steps[name](s);
      const { why } = Object.fromEntries(
        new URL(s.loads.at(-1).url).searchParams,
      );
      assert.notEqual(why, "null", path.join(" "));
      s.isUp = true;
      s.page = "opens";
      // As the watcher does: a connection that is cut is looked for again.
      s.pass(120_000);
      assert.equal(s.shown, PANEL, `${service}: ${path.join(" ")}`);
      count += 1;
    }
    if (path.length < 4) for (const name of names) walk([...path, name]);
  };
  walk([]);
  assert.ok(count > 40_000, String(count));
});

test("the Dock counts only the repo that is seen", () => {
  const s = stage({ isUp: true });
  s.pass(100);
  s.stage.waiting(
    [
      { repo: "acme/widgets", count: 3 },
      { repo: "acme/shop", count: 1 },
    ],
    null,
  );
  assert.equal(s.badge, 0);
  s.stage.navigated(`${PANEL}shop`);
  assert.equal(s.badge, 1);
  s.stage.navigated(`${PANEL}widgets`);
  assert.equal(s.badge, 3);
});

test("opening the panel from another repo takes the window there, and nothing else does", () => {
  const s = stage({ isUp: true });
  s.pass(100);
  const all = [
    { repo: "acme/widgets", count: 3 },
    { repo: "acme/shop", count: 1 },
  ];
  s.stage.waiting(all, "acme/widgets");
  s.stage.navigated(`${PANEL}widgets`);
  s.stage.waiting(all, "acme/widgets");
  assert.equal(s.shown, PANEL);
  s.stage.waiting(all, "acme/shop");
  s.pass(100);
  assert.equal(s.shown, `${PANEL}shop`);
});
