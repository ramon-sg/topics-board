// Tests of how often the panel reads by itself, with a clock that moves only when told.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Events } from "../dist/events.js";
import { browser } from "./page-fakes.mjs";

const MINUTE = 60_000;

/** The notices over a false reader that only counts, and pages that come and leave. */
function events(context) {
  const clock = browser(context, () => [200, {}]);
  const reads = { full: 0, local: 0, doneAt: -Infinity };
  const full = () => {
    reads.full += 1;
    reads.doneAt = Date.now();
  };
  const reader = {
    onChange: () => {},
    last: () => null,
    current: async (reuseMs = 5000) => {
      if (Date.now() - reads.doneAt >= reuseMs) full();
    },
    readSoon: full,
    readLocalSoon: () => (reads.local += 1),
  };
  const all = new Events(reader);
  context.after(() => all.close());
  return {
    ...clock,
    reader,
    /** Counts what is read while some time goes by. */
    during: async (ms) => {
      const before = { ...reads };
      await clock.pass(ms);
      return {
        full: reads.full - before.full,
        local: reads.local - before.local,
      };
    },
    /** What is read at once by doing something. */
    by: async (run) => {
      const before = reads.full;
      run();
      await clock.breathe();
      return reads.full - before;
    },
    join: (isQuiet) => {
      const response = Object.assign(new EventEmitter(), {
        text: "",
        writableLength: 0,
        writeHead() {},
        write(text) {
          this.text += text;
        },
        end() {},
        destroy() {},
      });
      all.add({ method: "GET", socket: {} }, response, isQuiet);
      return { response, leave: () => response.emit("close") };
    },
  };
}

test("while only the quiet ones listen it reads little, and still beats", async (context) => {
  const e = events(context);
  const app = e.join(true);
  await e.pass(1);

  assert.deepEqual(await e.during(15 * MINUTE), { full: 3, local: 30 });
  assert.equal(app.response.text.match(/event: beat/g).length, 36);
  e.reader.onChange({ cards: [] });
  assert.match(app.response.text, /event: board/);
});

test("a page brings the usual rhythm at once, and it goes when the page leaves", async (context) => {
  const e = events(context);
  e.join(true);
  await e.pass(3 * MINUTE);

  let page;
  assert.equal(await e.by(() => (page = e.join(false))), 1);
  assert.deepEqual(await e.during(5 * MINUTE), { full: 5, local: 60 });
  const other = e.join(false);
  page.leave();
  assert.deepEqual(await e.during(MINUTE), { full: 1, local: 12 });
  other.leave();
  assert.deepEqual(await e.during(5 * MINUTE), { full: 1, local: 10 });
});

test("a page that comes back soon reads nothing more", async (context) => {
  const e = events(context);
  e.join(true);
  await e.pass(30_000);
  assert.equal(await e.by(() => e.join(false)), 0);
});

test("a quiet one that joins or leaves changes nothing of a page's rhythm", async (context) => {
  const e = events(context);
  e.join(false);
  await e.pass(50_000);
  const app = e.join(true);
  assert.deepEqual(await e.during(11_000), { full: 1, local: 2 });
  app.leave();
  assert.deepEqual(await e.during(MINUTE), { full: 1, local: 12 });
});

test("a quiet one that connects again does not read each time", async (context) => {
  const e = events(context);
  assert.equal(await e.by(() => e.join(true).leave()), 1);
  await e.pass(2 * MINUTE);
  assert.equal(await e.by(() => e.join(true).leave()), 0);
  assert.deepEqual(await e.during(10 * MINUTE), { full: 0, local: 0 });
});
