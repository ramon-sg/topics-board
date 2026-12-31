// Tests of the fixed link: what is published, what is never touched, and that it comes back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import {
  linkNow,
  LinkError,
  oldNames,
  publish,
  unpublish,
} from "../dist/publish.js";
import { LinkKeeper } from "../dist/link-keeper.js";
import { config, mac } from "./fake-mac.mjs";
import { STATUS, until } from "./panel.mjs";
import {
  CERTIFIED,
  HOST,
  OTHERS,
  tailscale,
  to,
  web,
} from "./fake-tailscale.mjs";

const PORT = 4999;
const LINK = `http://${HOST}:${PORT}`;
const PUBLISH = `serve --bg --http ${PORT} ${PORT}`;
const SAFE_LINK = `https://${HOST}:${PORT}`;
const SAFE_PUBLISH = `serve --bg --https ${PORT} ${PORT}`;
const OFF = `serve --http=${PORT} off`;
const SAFE = web(PORT, to(PORT), { HTTPS: true });

test("it is published once, in its port, and the rest stays", async (context) => {
  const t = tailscale(mac(context));

  assert.equal(await linkNow(PORT, t.programs), null);
  assert.equal(await publish(PORT, t.programs), LINK);
  assert.equal(await publish(PORT, t.programs), LINK);
  assert.equal(await linkNow(PORT, t.programs), LINK);

  assert.deepEqual(t.changes(), [PUBLISH]);
  assert.deepEqual(t.serve(), web(PORT, to(PORT)));
});

test("with certificates it is published with https, and taken away", async (context) => {
  const t = tailscale(mac(context));
  t.set({ status: CERTIFIED });

  assert.equal(await publish(PORT, t.programs), SAFE_LINK);
  assert.equal(await publish(PORT, t.programs), SAFE_LINK);
  assert.equal(await linkNow(PORT, t.programs), SAFE_LINK);
  assert.deepEqual(t.serve(), SAFE);

  assert.equal(await unpublish(PORT, t.programs), "removed");
  assert.deepEqual(t.serve(), OTHERS);
  assert.deepEqual(t.changes(), [SAFE_PUBLISH, `serve --https=${PORT} off`]);
});

for (const CertDomains of [null, [], ["other.tail1.ts.net"], "x", [1]]) {
  test(`certificates of ${JSON.stringify(CertDomains)} are none of this computer`, async (context) => {
    const t = tailscale(mac(context));
    t.set({ status: { ...STATUS, CertDomains } });
    assert.equal(await publish(PORT, t.programs), LINK);
  });
}

test("one with http becomes https once there are certificates, and never goes back", async (context) => {
  const t = tailscale(mac(context));
  await publish(PORT, t.programs);
  t.set({ status: CERTIFIED });

  assert.equal(await publish(PORT, t.programs), SAFE_LINK);
  assert.deepEqual(t.serve(), SAFE);
  assert.deepEqual(t.changes(), [PUBLISH, OFF, SAFE_PUBLISH]);

  t.set({ status: STATUS });
  assert.equal(await publish(PORT, t.programs), SAFE_LINK);
  assert.equal(t.changes().length, 3);
});

for (const [name, state] of [
  ["is refused", { refusesScheme: "https" }],
  ["does not stay", { forgetsScheme: "https" }],
]) {
  test(`an https that ${name} leaves the http there was, and says so`, async (context) => {
    const t = tailscale(mac(context));
    await publish(PORT, t.programs);
    t.set({ status: CERTIFIED, ...state });
    const told = [];

    const link = await publish(PORT, t.programs, {
      onNotSecured: (text) => told.push(text),
    });
    assert.equal(link, LINK);
    assert.deepEqual(t.serve(), web(PORT, to(PORT)));
    assert.equal(told.length, 1);
    assert.match(told[0], /https/);

    const before = t.changes().length;
    await publish(PORT, t.programs, { maySecure: false });
    assert.equal(t.changes().length, before);
  });
}

test("one of something else is not changed to https", async (context) => {
  const t = tailscale(mac(context));
  const serve = web(PORT, to(3000));
  t.set({ status: CERTIFIED, serve });
  await assert.rejects(publish(PORT, t.programs), LinkError);
  assert.deepEqual([t.changes(), t.serve()], [[], serve]);
});

test("a Mac that was renamed gets https also over the http of its old name", async (context) => {
  const t = tailscale(mac(context));
  t.set({
    status: CERTIFIED,
    serve: web(PORT, to(PORT), undefined, "old.tail1.ts.net"),
  });
  assert.equal(await publish(PORT, t.programs), SAFE_LINK);
  assert.deepEqual(await oldNames(PORT, t.programs), ["old.tail1.ts.net"]);
});

for (const [name, serve, says] of [
  ["another address", web(PORT, to(3000)), /http:\/\/127\.0\.0\.1:3000/],
  [
    "something else in another path",
    web(PORT, { ...to(PORT), "/x": { Path: "/srv/x" } }),
    /\/x/,
  ],
  ["a text", web(PORT, { "/": { Text: "hola" } }), /«\/»/],
  [
    "another address with https",
    web(PORT, to(3000), { HTTPS: true }),
    /127\.0\.0\.1:3000/,
  ],
  [
    "a tcp forwarder",
    { ...OTHERS, TCP: { [PORT]: { TCPForward: "127.0.0.1:5432" } } },
    /127\.0\.0\.1:5432/,
  ],
  [
    "funnel",
    { ...web(PORT, to(PORT)), AllowFunnel: { [`${HOST}:${PORT}`]: true } },
    /Funnel/,
  ],
  [
    "a terminal",
    { ...OTHERS, Foreground: { abc: web(PORT, to(PORT)) } },
    /terminal/,
  ],
]) {
  test(`a port used by ${name} is told and not touched`, async (context) => {
    const t = tailscale(mac(context));
    t.set({ serve });

    await assert.rejects(publish(PORT, t.programs), (error) => {
      assert.ok(error instanceof LinkError);
      assert.match(error.message, says);
      assert.match(error.message, new RegExp(String(PORT)));
      return true;
    });
    assert.equal(await unpublish(PORT, t.programs), "other");
    assert.equal(await linkNow(PORT, t.programs), null);
    assert.deepEqual([t.changes(), t.serve()], [[], serve]);
  });
}

test("a funnel or a terminal in another port does not matter", async (context) => {
  const t = tailscale(mac(context));
  const serve = {
    ...OTHERS,
    AllowFunnel: { [`${HOST}:443`]: true },
    Foreground: { abc: web(8080, to(PORT)) },
  };
  t.set({ serve });

  assert.equal(await publish(PORT, t.programs), LINK);
  assert.deepEqual(t.serve().AllowFunnel, serve.AllowFunnel);
  assert.deepEqual(t.serve().Foreground, serve.Foreground);
});

test("removing it leaves the others as they were", async (context) => {
  const t = tailscale(mac(context));
  assert.equal(await unpublish(PORT, t.programs), "none");
  await publish(PORT, t.programs);

  assert.equal(await unpublish(PORT, t.programs), "removed");
  assert.deepEqual(t.serve(), OTHERS);
  assert.deepEqual(t.changes(), [PUBLISH, `serve --http=${PORT} off`]);
});

test("a Mac that was renamed is published again with its new name", async (context) => {
  const t = tailscale(mac(context));
  t.set({ serve: web(PORT, to(PORT), undefined, "old.tail1.ts.net") });

  assert.equal(await linkNow(PORT, t.programs), null);
  assert.equal(await unpublish(PORT, t.programs), "renamed");
  assert.deepEqual(t.changes(), []);
  assert.equal(await publish(PORT, t.programs), LINK);
  assert.deepEqual(await oldNames(PORT, t.programs), ["old.tail1.ts.net"]);

  // NOTE: what is left of the old name does not serve anything, so it is a free port.
  assert.equal(await unpublish(PORT, t.programs), "removed");
  assert.deepEqual(await oldNames(PORT, t.programs), ["old.tail1.ts.net"]);
  assert.equal(await unpublish(PORT, t.programs), "none");
  assert.equal(await publish(PORT, t.programs), LINK);
});

for (const [name, serve] of [
  ["a TCP that is a list", { TCP: [] }],
  ["a port of TCP that is a text", { TCP: { [PORT]: "x" } }],
  ["another port that is a text", { TCP: { 443: "x" } }],
  ["an HTTP that is a text", { TCP: { [PORT]: { HTTP: "yes" } } }],
  ["a Web that is a text", { Web: "x" }],
  ["a site that is a list", { Web: { [`${HOST}:${PORT}`]: [] } }],
  ["Handlers that are a text", { Web: { [`${HOST}:443`]: { Handlers: "x" } } }],
  [
    "a handler that is a text",
    { Web: { [`${HOST}:${PORT}`]: { Handlers: { "/": "x" } } } },
  ],
  ["a Foreground that is a list", { Foreground: [1] }],
  ["a terminal that is a text", { Foreground: { abc: "x" } }],
  ["a terminal with a wrong TCP", { Foreground: { abc: { TCP: 1 } } }],
  ["an AllowFunnel that is a text", { AllowFunnel: "x" }],
  ["a funnel that is a text", { AllowFunnel: { [`${HOST}:443`]: "yes" } }],
  ["no known key", { Ports: {} }],
  ["a list", []],
]) {
  test(`a status with ${name} is not a free port`, async (context) => {
    const t = tailscale(mac(context));
    t.set({ serve });
    for (const act of [publish, unpublish, linkNow]) {
      await assert.rejects(act(PORT, t.programs), (error) => {
        assert.ok(error instanceof LinkError, String(error));
        return true;
      });
    }
    assert.deepEqual([t.changes(), t.serve()], [[], serve]);
  });
}

for (const serve of [{}, null, { TCP: null, Web: null }, { Services: {} }]) {
  test(`${JSON.stringify(serve)} is a free port`, async (context) => {
    const t = tailscale(mac(context));
    t.set({ serve });
    assert.equal(await linkNow(PORT, t.programs), null);
    assert.equal(await unpublish(PORT, t.programs), "none");
  });
}

for (const [name, state, says] of [
  ["does not answer", { down: true }, /no responde/],
  ["is off", { status: { BackendState: "Stopped" } }, /apagado/],
  ["is logged out", { status: { BackendState: "NeedsLogin" } }, /sesión/],
  ["is starting", { status: { BackendState: "Starting" } }, /todavía/],
  [
    "has no owner",
    { status: { BackendState: "Running", Self: {}, User: {} } },
    /dueño/,
  ],
  ["refuses", { refuses: "Access denied: operator" }, /Access denied/],
  [
    "has to be allowed to publish",
    { refuses: "Serve is not enabled.\nhttps://login.tailscale.com/f/serve?x" },
    /https:\/\/login\.tailscale\.com\/f\/serve\?x/,
  ],
  ["does not keep it", { forgets: true }, /no quedó/],
]) {
  test(`a tailscale that ${name} is told`, async (context) => {
    const t = tailscale(mac(context));
    t.set(state);

    await assert.rejects(publish(PORT, t.programs), (error) => {
      assert.ok(error instanceof LinkError);
      assert.match(error.message, says);
      return true;
    });
    assert.deepEqual(t.serve(), OTHERS);
  });
}

test("no tailscale is told", async (context) => {
  const { programs } = mac(context);
  await assert.rejects(publish(PORT, programs), /Instala Tailscale/);
});

const TIMES = { lookMs: 10, firstMs: 40, mostMs: 100, renewMs: 60 };

function keeper(context, more = {}) {
  // NOTE: these run in order, and one that fails skips the rest: a keeper that goes on would
  // hold the whole run, so it ends before its folder is deleted.
  let end = () => {};
  context.after(() => end());
  const t = tailscale(mac(context));
  const known = { config: config({ tailscale: true, port: PORT }), links: [] };
  const log = [];
  const kept = new LinkKeeper(
    {
      config: () => known.config,
      programs: t.programs,
      log: (line) => log.push(line),
      onChange: () => known.links.push(kept.current()),
    },
    { ...TIMES, ...more },
  );
  end = () => kept.stop();
  return { ...t, kept, known, log };
}

test("a tailscale that starts after the panel is waited for, more and more slowly", async (context) => {
  const k = keeper(context);
  k.set({ down: true });
  k.kept.start(PORT);
  await until(() => k.calls().length >= 3);
  assert.equal(k.kept.current(), null);
  // NOTE: the same reason is told once.
  assert.equal(k.log.length, 1);

  k.set({ down: false });
  await until(() => k.kept.current() === LINK);
  assert.deepEqual([k.known.links, k.changes()], [[LINK], [PUBLISH]]);
});

test("one that is removed by someone comes back, and what is there is not published again", async (context) => {
  const k = keeper(context);
  k.kept.start(PORT);
  await until(() => k.calls().length >= 8);
  assert.deepEqual(k.changes(), [PUBLISH]);

  k.set({ serve: OTHERS });
  await until(() => k.changes().length === 2);
  await until(() => k.serve().TCP[PORT] !== undefined);
});

test("nothing is published while it is off, nor in a port that is not of the settings", async (context) => {
  const k = keeper(context);
  k.known.config = config({ tailscale: false, port: PORT });
  k.kept.start(PORT);
  await sleep(400);
  k.known.config = config({ tailscale: true, port: PORT + 1 });
  await sleep(400);
  assert.deepEqual(k.calls(), []);

  k.known.config = config({ tailscale: true, port: PORT });
  await until(() => k.kept.current() === LINK);
  k.known.config = config({ tailscale: false, port: PORT });
  await until(() => k.kept.current() === null);
});

test("Tailscale is not asked before it is time", async (context) => {
  const good = keeper(context, { renewMs: 60_000 });
  good.kept.start(PORT);
  await until(() => good.kept.current() === LINK);
  const bad = keeper(context, { firstMs: 60_000, mostMs: 60_000 });
  bad.set({ down: true });
  bad.kept.start(PORT);
  await until(() => bad.log.length === 1);

  await sleep(400);
  assert.deepEqual([good.calls().length, bad.calls().length], [4, 1]);
});

test("one published while it was turned off is taken away, however many tries", async (context) => {
  const k = keeper(context);
  // NOTE: the settings change just after they were looked at.
  let looks = 0;
  Object.defineProperty(k.known, "config", {
    get: () => config({ tailscale: (looks += 1) === 1, port: PORT }),
  });
  k.set({ keeps: true });
  k.kept.start(PORT);
  const offs = () => k.changes().filter((call) => call.endsWith("off")).length;
  await until(() => offs() >= 2);
  assert.ok(k.serve().TCP[PORT]);
  assert.equal(k.kept.current(), null);

  k.set({ keeps: false });
  await until(() => k.serve().TCP[PORT] === undefined);
  const before = offs();
  await sleep(300);
  assert.equal(offs(), before);
});

const LOGGED_OUT = { BackendState: "NeedsLogin", Self: { DNSName: "" } };

test("without a session nobody can say whose the port is, and nothing is removed", async (context) => {
  const t = tailscale(mac(context));
  await publish(PORT, t.programs);
  t.set({ status: LOGGED_OUT });

  await assert.rejects(unpublish(PORT, t.programs), (error) => {
    assert.ok(error instanceof LinkError);
    assert.match(error.message, /sesión/);
    return true;
  });
  assert.deepEqual(t.changes(), [PUBLISH]);
});

test("what has to be taken away waits for the session to come back", async (context) => {
  const k = keeper(context);
  let looks = 0;
  Object.defineProperty(k.known, "config", {
    get: () => config({ tailscale: (looks += 1) === 1, port: PORT }),
  });
  k.set({ keeps: true });
  k.kept.start(PORT);
  await until(() => k.changes().length >= 2);
  k.set({ keeps: false, status: LOGGED_OUT });
  await until(() => k.log.some((line) => /sesión/.test(line)));
  await sleep(300);
  assert.ok(k.serve().TCP[PORT]);

  k.set({ status: STATUS });
  await until(() => k.serve().TCP[PORT] === undefined);
});

test("the keeper gives https when it can, tries it once and does not go back", async (context) => {
  const k = keeper(context);
  k.set({ refusesScheme: "https" });
  k.kept.start(PORT);
  await until(() => k.kept.current() === LINK);
  assert.equal(k.kept.scheme(), "http");
  k.set({ status: CERTIFIED });
  await until(() => k.changes().includes(SAFE_PUBLISH));
  await until(() => k.log.length === 1);
  const before = k.calls().length;
  await until(() => k.calls().length > before + 6);
  assert.equal(k.changes().filter((one) => one === SAFE_PUBLISH).length, 1);
  assert.equal(k.kept.current(), LINK);
  assert.equal(k.log.length, 1);

  const other = keeper(context);
  other.set({ status: CERTIFIED, serve: web(PORT, to(PORT)) });
  other.kept.start(PORT);
  await until(() => other.kept.current() === SAFE_LINK);
  other.set({ status: STATUS });
  const calls = other.calls().length;
  await until(() => other.calls().length > calls + 6);
  assert.equal(other.kept.current(), SAFE_LINK);
  assert.deepEqual(other.serve(), SAFE);

  // NOTE: what is known of the scheme stays while Tailscale does not answer.
  other.set({ down: true });
  await until(() => other.kept.current() === null);
  assert.equal(other.kept.scheme(), "https");
});

test("the scheme can be asked for without the settings on", async (context) => {
  const k = keeper(context);
  k.set({ serve: web(PORT, to(PORT)) });
  assert.equal(k.kept.scheme(), null);
  await k.kept.look(PORT);
  assert.equal(k.kept.scheme(), "http");
  const before = k.calls().length;
  await k.kept.look(PORT);
  assert.equal(k.calls().length, before);
});

test("ending leaves it published", async (context) => {
  const k = keeper(context);
  k.kept.start(PORT);
  await until(() => k.kept.current() === LINK);
  k.kept.stop();
  assert.deepEqual(k.serve(), web(PORT, to(PORT)));
});

test("without tailscale nothing is told, and it is published once there is one", async (context) => {
  const t = tailscale(mac(context));
  const log = [];
  let isThere = false;
  const kept = new LinkKeeper(
    {
      config: () => config({ tailscale: true, port: PORT }),
      programs: {
        ...t.programs,
        find: (name) => (isThere ? t.programs.find(name) : null),
      },
      log: (line) => log.push(line),
      onChange: () => {},
    },
    TIMES,
  );
  kept.start(PORT);
  await sleep(200);
  assert.deepEqual([log, t.calls()], [[], []]);
  isThere = true;
  try {
    await until(() => kept.current() === LINK);
  } finally {
    kept.stop();
  }
});
