// Tests of the address of each repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pathOfRepo, repoAt } from "../dist/address.js";

test("a repo is at its name, and at its name with its owner", () => {
  const repos = ["acme/widgets", "acme/shop"];
  assert.equal(pathOfRepo("acme/shop", repos), "/shop");
  for (const path of ["/shop", "/SHOP", "/shop/", "/acme/shop"]) {
    assert.equal(repoAt(path, repos), "acme/shop", path);
  }
  for (const path of ["/", "", "/nope", "/acme", "/api"]) {
    assert.equal(repoAt(path, repos), null, path);
  }
});

test("of two with the same name, the first keeps the short address", () => {
  const repos = ["acme/shop", "leo/shop"];
  assert.equal(pathOfRepo("acme/shop", repos), "/shop");
  assert.equal(pathOfRepo("leo/shop", repos), "/leo/shop");
  assert.equal(repoAt("/shop", repos), "acme/shop");
  assert.equal(repoAt("/leo/shop", repos), "leo/shop");
});

test("a name that could be another address goes with its owner", () => {
  const repos = ["acme/app.js", "acme/api", "acme/<b>"];
  assert.equal(pathOfRepo("acme/app.js", repos), "/acme/app.js");
  assert.equal(pathOfRepo("acme/api", repos), "/acme/api");
  assert.equal(repoAt("/<b>", repos), null);
  assert.equal(repoAt("/acme/<b>", repos), null);
});
