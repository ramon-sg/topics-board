// Tests of `topics-board link`: the setting, the address and the QR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { encode } from "uqr";
import { boardFile } from "../dist/config.js";
import { link } from "../dist/link.js";
import { qrOf } from "../dist/qr.js";
import { mac } from "./fake-mac.mjs";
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
const ROW = /^\u001b\[38;5;16;48;5;231m([ ▀▄█]+)\u001b\[0m$/u;

test("the QR says the address, with its quiet zone and its own two colors", () => {
  const rows = qrOf(LINK)
    .split("\n")
    .flatMap((line) => {
      const [, cells] = ROW.exec(line);
      return ["▀█", "▄█"].map((dark) =>
        [...cells].map((cell) => dark.includes(cell)),
      );
    });
  const { data, size } = encode(LINK, { border: 4 });

  assert.equal(rows[0].length, size);
  assert.deepEqual(rows.slice(0, size), data);
  assert.ok(
    rows
      .slice(size)
      .flat()
      .every((dark) => !dark),
  );
  for (const edge of [0, 1, 2, 3]) {
    assert.ok(rows[edge].every((dark) => !dark));
    assert.ok(rows.every((row) => !row[edge] && !row.at(-1 - edge)));
  }
  assert.ok(rows[4][4]);
});

function setup(context, settings = { port: PORT, other: 1 }) {
  const s = mac(context);
  const t = tailscale(s);
  const env = { HOME: join(s.tmp, "home") };
  const file = boardFile(env);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings));
  const said = [];
  return {
    ...t,
    cache: join(env.HOME, ".cache"),
    file,
    said: () => said.join("\n"),
    settings: () => JSON.parse(readFileSync(file, "utf8")),
    run: async (isOff = false, more = {}) => {
      said.length = 0;
      return link(isOff, {
        env,
        programs: { ...t.programs, env: { ...t.programs.env, ...env } },
        say: (line) => said.push(line),
        warn: (line) => said.push(line),
        canDraw: true,
        ...more,
      });
    },
  };
}

test("link turns it on, publishes and shows how to use it", async (context) => {
  const s = setup(context);

  assert.equal(await s.run(), 0);
  assert.deepEqual(s.settings(), { port: PORT, other: 1, tailscale: true });
  assert.deepEqual(s.serve(), web(PORT, to(PORT)));
  assert.ok(s.said().includes(LINK));
  assert.ok(s.said().includes(qrOf(LINK)));
  assert.match(s.said(), /«Agregar a inicio»/);
  assert.match(s.said(), /no está abierto/);
  const hints = s.said().match(/^.*certificados HTTPS.*$/gm);
  assert.equal(hints.length, 1);
  assert.match(hints[0], /login\.tailscale\.com\/admin\/dns/);
});

test("with certificates the address and the QR have https, without the hint", async (context) => {
  const s = setup(context);
  await s.run();
  s.set({ status: CERTIFIED });

  assert.equal(await s.run(), 0);
  const safe = `https://${HOST}:${PORT}`;
  assert.ok(s.said().includes(`Panel en ${safe}`));
  assert.ok(s.said().includes(qrOf(safe)));
  assert.doesNotMatch(s.said(), /certificados HTTPS/);
  assert.equal(await s.run(true), 0);
  assert.deepEqual(s.serve(), OTHERS);
});

test("an https that cannot be is told instead of the hint", async (context) => {
  const s = setup(context);
  await s.run();
  s.set({ status: CERTIFIED, refusesScheme: "https" });
  assert.equal(await s.run(), 0);
  assert.ok(s.said().includes(LINK));
  assert.match(s.said(), /no certificate/);
  assert.doesNotMatch(s.said(), /admin\/dns/);
});

test("where a QR cannot be drawn there is only the address", async (context) => {
  const s = setup(context);
  assert.equal(await s.run(false, { canDraw: false }), 0);
  assert.ok(s.said().includes(LINK));
  assert.ok(!s.said().includes("\u001b"));
});

async function answering(context, health) {
  const server = createServer((_request, response) => response.end(health));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  context.after(() => server.close());
  return setup(context, { port: server.address().port });
}

test("with the panel open nothing is said of it", async (context) => {
  const health = '{"ok":true,"name":"topics-board","version":"9.9.9"}';
  const s = await answering(context, health);

  assert.equal(await s.run(), 0);
  assert.doesNotMatch(s.said(), /no está abierto/);
});

test("another program that says it is well is not taken for the panel", async (context) => {
  const s = await answering(context, '{"ok":true,"version":"9.9.9"}');

  assert.equal(await s.run(), 1);
  assert.match(s.said(), /responde otro programa/);
  assert.deepEqual(s.changes(), []);
});

test("a port of another program is not published", async (context) => {
  const server = createServer((_request, response) => response.end("hola"));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  context.after(() => server.close());
  const { port } = server.address();
  const s = setup(context, { port });

  assert.equal(await s.run(), 1);
  assert.match(s.said(), new RegExp(`${port}.*otro programa`));
  assert.deepEqual([s.changes(), s.settings()], [[], { port }]);
});

test("a Mac that was renamed is told its old name and how to remove it", async (context) => {
  const s = setup(context);
  s.set({ serve: web(PORT, to(PORT), undefined, "old.tail1.ts.net") });
  for (const isOff of [true, false, true]) {
    await s.run(isOff);
    assert.match(s.said(), /old\.tail1\.ts\.net/);
    assert.match(s.said(), new RegExp(`tailscale serve --http=${PORT} off`));
  }
});

const OLD = 4998;

test("the port it had before is taken away once nothing answers there", async (context) => {
  const s = setup(context, { port: OLD });
  await s.run();
  writeFileSync(s.file, JSON.stringify({ port: PORT }));

  assert.equal(await s.run(), 0);
  assert.deepEqual(s.serve(), web(PORT, to(PORT)));
  assert.match(s.said(), new RegExp(`puerto ${OLD}`));
  assert.equal(s.changes().at(-1), `serve --http=${OLD} off`);
  await s.run();
  assert.doesNotMatch(s.said(), new RegExp(`puerto ${OLD}`));
});

test("what the service wrote down is seen from a terminal with another cache", async (context) => {
  const s = setup(context, { port: OLD });
  await s.run();
  writeFileSync(s.file, JSON.stringify({ port: PORT }));

  const env = {
    ...s.programs.env,
    HOME: dirname(s.cache),
    XDG_CACHE_HOME: join(dirname(s.cache), "other-cache"),
  };
  assert.equal(await s.run(false, { programs: { ...s.programs, env } }), 0);
  assert.deepEqual(s.serve(), web(PORT, to(PORT)));
});

test("one with https is taken away as such, also with --off", async (context) => {
  const s = setup(context, { port: OLD });
  s.set({ status: CERTIFIED });
  await s.run();
  writeFileSync(s.file, JSON.stringify({ port: PORT }));

  assert.equal(await s.run(true), 0);
  assert.deepEqual(s.serve(), OTHERS);
  assert.equal(s.changes().at(-1), `serve --https=${OLD} off`);
});

test("a port like it that this panel did not publish is only told, with the command", async (context) => {
  const s = setup(context);
  const serve = web(OLD, to(OLD));
  s.set({ serve });

  assert.equal(await s.run(), 0);
  assert.ok(s.serve().TCP[OLD]);
  assert.match(s.said(), new RegExp(`tailscale serve --http=${OLD} off`));
});

test("one of ours that cannot be taken away is told, with the command", async (context) => {
  const s = setup(context, { port: OLD });
  await s.run();
  writeFileSync(s.file, JSON.stringify({ port: PORT }));
  s.set({ keeps: true });
  assert.equal(await s.run(), 0);
  assert.match(s.said(), new RegExp(`tailscale serve --http=${OLD} off`));
});

test("the port before is left while a panel answers there, and told if it is another program", async (context) => {
  let health = '{"ok":true,"name":"topics-board","version":"9.9.9"}';
  const server = createServer((_request, response) => response.end(health));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  context.after(() => server.close());
  const { port } = server.address();
  const s = setup(context, { port });
  await s.run();
  writeFileSync(s.file, JSON.stringify({ port: PORT }));

  await s.run();
  assert.doesNotMatch(s.said(), new RegExp(`${port} off`));
  health = "hola";
  await s.run();
  assert.match(s.said(), new RegExp(`tailscale serve --http=${port} off`));
  assert.ok(s.serve().TCP[port]);

  // NOTE: of a port that was not published by the panel nothing is said while it is used.
  rmSync(join(s.cache, "topics-board", "link"), { recursive: true });
  await s.run();
  assert.doesNotMatch(s.said(), new RegExp(`${port} off`));
});

test("link --off undoes both and leaves the rest", async (context) => {
  const s = setup(context);
  await s.run();

  assert.equal(await s.run(true), 0);
  assert.deepEqual([s.settings().tailscale, s.serve()], [false, OTHERS]);
  assert.equal(await s.run(true), 0);
  assert.match(s.said(), /no estaba/i);
});

test("link --off does not touch what is not of the panel", async (context) => {
  const s = setup(context);
  const serve = web(PORT, to(3000));
  s.set({ serve });

  assert.equal(await s.run(true), 0);
  assert.deepEqual([s.serve(), s.settings().tailscale], [serve, false]);
  assert.match(s.said(), /otra cosa/);
});

test("without tailscale it fails, and is published when there is one", async (context) => {
  const s = setup(context);
  s.set({ status: { BackendState: "Stopped" } });

  assert.equal(await s.run(), 1);
  assert.match(s.said(), /apagado/);
  assert.match(s.said(), /solo cuando se pueda/);
  assert.equal(s.settings().tailscale, true);
});

test("settings that cannot be read are told and nothing is published", async (context) => {
  const s = setup(context);
  writeFileSync(s.file, "{");
  assert.equal(await s.run(), 1);
  assert.match(s.said(), /no es un JSON válido/);
  assert.deepEqual(s.calls(), []);
});

const REPOS = {
  "acme/widgets": { path: "/w/widgets" },
  "acme/shop": { path: "/w/shop" },
};

test("each repo has its address; one that is asked for has the QR", async (context) => {
  const s = setup(context, { port: PORT, repos: REPOS });

  assert.equal(await s.run(), 0);
  assert.ok(s.said().includes(`acme/widgets en ${LINK}/widgets`));
  assert.ok(s.said().includes(`acme/shop en ${LINK}/shop`));
  assert.ok(s.said().includes(qrOf(LINK)));

  assert.equal(await s.run(false, { repo: "Acme/Shop" }), 0);
  assert.ok(s.said().includes(qrOf(`${LINK}/shop`)));
  assert.doesNotMatch(s.said(), /widgets/);

  await s.run(true);
  assert.equal(await s.run(false, { repo: "acme/nope" }), 1);
  assert.match(s.said(), /acme\/nope no está en el panel/);
  assert.equal(s.settings().tailscale, false);
});
