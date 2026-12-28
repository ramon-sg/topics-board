// Tests of `isAllowed`: who gets in, one row for each case.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowed, isLocalHost } from "../dist/access.js";

const RULES = {
  port: 4999,
  tailnetHost: "mac-ana.tail1.ts.net",
  owner: "ana@example.com",
  scheme: "https",
};
const PLAIN = { scheme: "http" };
const LOCAL = ["Host", "127.0.0.1:4999"];
const FULL = ["Host", "mac-ana.tail1.ts.net:4999"];
const SHORT = ["Host", "mac-ana:4999"];
const ANA = ["Tailscale-User-Login", "ana@example.com"];
const LEO = ["Tailscale-User-Login", "leo@example.com"];
const FORWARDED = ["X-Forwarded-For", "100.64.0.2"];
const JSON_TYPE = ["Content-Type", "application/json"];
const origin = (value) => ["Origin", value];
const site = (value) => ["Sec-Fetch-Site", value];
const OWN = origin("http://127.0.0.1:4999");

// Each row: what it is, whether it passes, its headers and what is different in the rules.
const GETS = [
  ["127.0.0.1", true, [LOCAL]],
  ["localhost", true, [["Host", "localhost:4999"]]],
  ["localhost in capitals", true, [["host", "LocalHost:4999"]]],
  ["no Host", false, []],
  ["an empty Host", false, [["Host", ""]]],
  ["another Host", false, [["Host", "evil.example:4999"]]],
  [
    "a Host that starts as a local one",
    false,
    [["Host", "127.0.0.1.evil.example:4999"]],
  ],
  ["another port", false, [["Host", "127.0.0.1:4998"]]],
  ["no port", false, [["Host", "127.0.0.1"]]],
  ["any other address of this computer", false, [["Host", "0.0.0.0:4999"]]],
  ["the same local Host twice", false, [LOCAL, LOCAL]],
  ["two Hosts, the local one first", false, [LOCAL, FULL, ANA]],
  ["two Hosts, the local one last", false, [FULL, LOCAL, ANA]],
  ["local through a proxy", false, [LOCAL, FORWARDED]],
  ["local through a proxy, with the owner", false, [LOCAL, FORWARDED, ANA]],
  ["local with a login", false, [LOCAL, ANA]],
  [
    "local with anything of Tailscale",
    false,
    [LOCAL, ["tailscale-user-name", "Ana"]],
  ],
  ["local with Forwarded", false, [LOCAL, ["Forwarded", "for=100.64.0.2"]]],
  ["tailnet, the owner", true, [FULL, ANA, FORWARDED]],
  ["tailnet by its short name", true, [SHORT, ANA, FORWARDED]],
  ["tailnet in capitals", true, [["Host", "Mac-Ana.Tail1.ts.net:4999"], ANA]],
  ["tailnet, another port", false, [["Host", "mac-ana:4998"], ANA]],
  ["tailnet, no login", false, [FULL, FORWARDED]],
  ["tailnet, another user", false, [FULL, LEO]],
  ["tailnet, an empty login", false, [FULL, ["Tailscale-User-Login", ""]]],
  ["tailnet, the owner twice", false, [FULL, ANA, ANA]],
  ["tailnet, the owner and another", false, [FULL, ANA, LEO]],
  [
    "tailnet, both in one header",
    false,
    [FULL, ["Tailscale-User-Login", "ana@example.com, leo@example.com"]],
  ],
  [
    "another computer of the tailnet",
    false,
    [["Host", "other.tail1.ts.net:4999"], ANA],
  ],
  ["tailnet, owner not known", false, [FULL, ANA], { owner: null }],
  [
    "tailnet, both empty",
    false,
    [FULL, ["Tailscale-User-Login", ""]],
    { owner: "" },
  ],
  ["tailnet, name not known", false, [FULL, ANA], { tailnetHost: null }],
  [
    "local, Tailscale not known",
    true,
    [LOCAL],
    { owner: null, tailnetHost: null },
  ],
  ["own Origin", true, [LOCAL, OWN]],
  [
    "own Origin in the tailnet",
    true,
    [FULL, ANA, origin("https://mac-ana.tail1.ts.net:4999")],
  ],
  [
    "own Origin in the tailnet with http",
    true,
    [FULL, ANA, origin("http://mac-ana.tail1.ts.net:4999")],
    PLAIN,
  ],
  [
    "http in the tailnet when it is https",
    false,
    [FULL, ANA, origin("http://mac-ana.tail1.ts.net:4999")],
  ],
  [
    "http in the tailnet when it is not known",
    false,
    [FULL, ANA, origin("http://mac-ana.tail1.ts.net:4999")],
    { scheme: null },
  ],
  [
    "https in the tailnet when it is not known",
    true,
    [FULL, ANA, origin("https://mac-ana.tail1.ts.net:4999")],
    { scheme: null },
  ],
  [
    "https in the tailnet when it is http",
    false,
    [FULL, ANA, origin("https://mac-ana.tail1.ts.net:4999")],
    PLAIN,
  ],
  [
    "https in the tailnet with another port",
    false,
    [FULL, ANA, origin("https://mac-ana.tail1.ts.net")],
  ],
  ["Origin of its other name", false, [["Host", "localhost:4999"], OWN]],
  ["Origin of another site", false, [LOCAL, origin("https://evil.example")]],
  ["Origin of another port", false, [LOCAL, origin("http://127.0.0.1:3000")]],
  [
    "Origin of another scheme",
    false,
    [LOCAL, origin("https://127.0.0.1:4999")],
  ],
  ["Origin null", false, [LOCAL, origin("null")]],
  ["two Origins", false, [LOCAL, OWN, origin("https://evil.example")]],
  ["typed address", true, [LOCAL, site("none")]],
  ["same origin", true, [LOCAL, site("same-origin")]],
  ["same site, another port", false, [LOCAL, site("same-site")]],
  ["cross site", false, [LOCAL, site("cross-site")]],
  ["cross site, the owner", false, [FULL, ANA, site("cross-site")]],
];

const POSTS = [
  ["whole", true, [LOCAL, OWN, JSON_TYPE]],
  [
    "with a charset",
    true,
    [LOCAL, OWN, ["Content-Type", "application/json; charset=utf-8"]],
  ],
  [
    "from the phone",
    true,
    [SHORT, ANA, origin("http://mac-ana:4999"), JSON_TYPE],
    PLAIN,
  ],
  [
    "from the phone with https",
    true,
    [FULL, ANA, origin("https://mac-ana.tail1.ts.net:4999"), JSON_TYPE],
  ],
  ["without Origin", false, [LOCAL, JSON_TYPE]],
  [
    "without Origin, same origin",
    false,
    [LOCAL, JSON_TYPE, site("same-origin")],
  ],
  ["the same Origin twice", false, [LOCAL, OWN, OWN, JSON_TYPE]],
  ["without a type", false, [LOCAL, OWN]],
  ["as text", false, [LOCAL, OWN, ["Content-Type", "text/plain"]]],
  [
    "as a form",
    false,
    [LOCAL, OWN, ["Content-Type", "application/x-www-form-urlencoded"]],
  ],
  [
    "with a type that starts the same",
    false,
    [LOCAL, OWN, ["Content-Type", "application/jsonp"]],
  ],
  [
    "with two types",
    false,
    [LOCAL, OWN, JSON_TYPE, ["Content-Type", "text/plain"]],
  ],
  [
    "from another user",
    false,
    [SHORT, LEO, origin("http://mac-ana:4999"), JSON_TYPE],
  ],
];

for (const [method, rows] of [
  ["GET", GETS],
  ["POST", POSTS],
]) {
  for (const [name, passes, headers, rules = {}] of rows) {
    test(`${method} ${name}: ${passes ? "passes" : "does not"}`, () => {
      const request = { method, rawHeaders: headers.flat() };

      assert.equal(isAllowed(request, { ...RULES, ...rules }), passes);
    });
  }
}

test("only the names of this computer for itself are local", () => {
  const isLocal = (host) =>
    isLocalHost({ method: "GET", rawHeaders: ["Host", host] }, 4999);

  assert.equal(isLocal("localhost:4999"), true);
  assert.equal(isLocal("mac-ana:4999"), false);
});
