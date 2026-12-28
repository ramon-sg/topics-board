// What the page finds in a browser, made by hand: a clock that moves only when told, requests
// and notices that answer what the test says, and a page without anything to look at.
const NAMES = [
  "fetch",
  "EventSource",
  "document",
  "addEventListener",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
];

// Kept once: a test may put the false ones twice, and Bun runs every file in one process.
const REAL = NAMES.map((name) => [
  name,
  Object.getOwnPropertyDescriptor(globalThis, name),
]);
const { now: realNow } = Date;
const { timeout: realTimeout } = AbortSignal;

/** Lets go on everything that does not wait for the clock. */
const breathe = async () => {
  for (let index = 0; index < 5; index += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

/**
 * Puts the false browser in place until the test ends.
 * @param {object} context - Of the test.
 * @param {(path: string, options: object) => unknown} answer - Gives `[status, data]`, a
 *   promise of it, or throws if the panel cannot be reached.
 */
export function browser(context, answer) {
  context.after(() => {
    for (const [name, value] of REAL) {
      if (value === undefined) delete globalThis[name];
      else Object.defineProperty(globalThis, name, value);
    }
    Date.now = realNow;
    AbortSignal.timeout = realTimeout;
  });

  let time = 1_000_000;
  let last = 0;
  const timers = new Map();
  const listeners = {};
  const listen = (name, run) => (listeners[name] ??= []).push(run);
  const add = (run, ms, every) => {
    last += 1;
    timers.set(last, { run, at: time + ms, every });
    return last;
  };
  const calls = [];
  const sources = [];
  const fakes = {
    fetch: async (path, options = {}) => {
      calls.push({ path, method: options.method ?? "GET", at: time });
      const [status, data] = await answer(path, options);
      return {
        status,
        text: async () =>
          typeof data === "string" ? data : JSON.stringify(data),
      };
    },
    EventSource: class {
      listeners = {};
      closed = false;
      constructor() {
        sources.push(this);
      }
      addEventListener(name, run) {
        this.listeners[name] = run;
      }
      close() {
        this.closed = true;
      }
      send(name, data = {}) {
        this.listeners[name]?.({ data: JSON.stringify(data) });
      }
    },
    document: { hidden: false, addEventListener: listen },
    addEventListener: listen,
    setTimeout: (run, ms = 0) => add(run, ms, null),
    setInterval: (run, ms) => add(run, ms, ms),
    clearTimeout: (id) => timers.delete(id),
    clearInterval: (id) => timers.delete(id),
  };
  for (const [name, value] of Object.entries(fakes)) {
    Object.defineProperty(globalThis, name, {
      value,
      configurable: true,
      writable: true,
    });
  }
  Date.now = () => time;
  AbortSignal.timeout = () => new AbortController().signal;

  return {
    calls,
    sources,
    source: () => sources.at(-1),
    asked: (path, method = "GET") =>
      calls.filter((one) => one.path === path && one.method === method),
    fire: (name, event = {}) => {
      for (const run of listeners[name] ?? []) run(event);
    },
    breathe,
    /** Moves the clock, running each thing at its time. */
    pass: async (ms) => {
      const end = time + ms;
      await breathe();
      for (;;) {
        const [next] = [...timers]
          .filter(([, { at }]) => at <= end)
          .sort(([, a], [, b]) => a.at - b.at);
        if (next === undefined) break;
        const [id, timer] = next;
        time = Math.max(time, timer.at);
        if (timer.every === null) timers.delete(id);
        else timer.at += timer.every;
        timer.run();
        await breathe();
      }
      time = end;
      await breathe();
    },
    /** The computer sleeps: the time goes by and nothing runs. */
    sleep: (ms) => {
      time += ms;
    },
  };
}

/** A page that only keeps what it is told. */
export function pageOf(board) {
  const page = {
    board,
    trouble: null,
    sheet: null,
    isRefreshing: false,
    busy: new Map(),
    failures: new Map(),
    settled: new Map(),
    dialog: { open: false, scrollTop: 0 },
    said: [],
    told: [],
    torn: [],
    tab: "yours",
    onDraw: () => {},
    onBoard: () => {},
    view: () => ({
      board: page.board,
      now: Date.now(),
      group: null,
      filter: "all",
      offline: page.trouble !== null,
      busy: page.busy,
      failures: page.failures,
      allHalves: false,
    }),
    draw: () => page.onDraw(),
    show: (next) => {
      page.board = next;
      page.onBoard();
      page.draw();
    },
    lost: (reason) => {
      page.trouble = { reason };
      page.draw();
    },
    open: (sheet) => {
      page.sheet = sheet;
      page.dialog.open = true;
      page.draw();
    },
    close: () => {
      page.sheet = null;
      page.dialog.open = false;
    },
    go: (tab) => {
      page.tab = tab;
    },
    say: (text) => page.said.push(text),
    tell: (text) => page.told.push(text),
    tear: (key) => page.torn.push(key),
  };
  return page;
}
