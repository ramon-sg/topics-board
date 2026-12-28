// Tests of what the page reads aloud.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tell } from "../dist/web/toast.js";
import { browser } from "./page-fakes.mjs";

/** An element that writes down each change of its text. */
function region() {
  const texts = [];
  let text = "";
  return {
    texts,
    get textContent() {
      return text;
    },
    set textContent(next) {
      if (next !== text) texts.push(next);
      text = next;
    },
  };
}

test("saying something in a sheet leaves nothing old in the page, and back", async (context) => {
  const b = browser(context, () => [200, {}]);
  const page = region();
  const sheet = region();
  tell(() => page, "Uno");
  await b.pass(100);
  assert.equal(page.textContent, "Uno");
  tell(() => sheet, "Dos");
  await b.pass(100);
  assert.deepEqual([page.textContent, sheet.textContent], ["", "Dos"]);
  tell(() => page, "Tres");
  await b.pass(100);
  assert.deepEqual([page.textContent, sheet.textContent], ["Tres", ""]);
  await b.pass(5000);
  assert.equal(page.textContent, "");
});

test("the same said twice is read twice, and empty in between for a moment", async (context) => {
  const b = browser(context, () => [200, {}]);
  const page = region();
  tell(() => page, "Guardado");
  await b.pass(1000);
  tell(() => page, "Guardado");
  assert.equal(page.textContent, "");
  await b.pass(50);
  assert.equal(page.textContent, "");
  await b.pass(50);
  assert.deepEqual(page.texts, ["Guardado", "", "Guardado"]);
  await b.pass(5000);
});

test("what comes together is read together", async (context) => {
  const b = browser(context, () => [200, {}]);
  const page = region();
  tell(() => page, "Uno");
  tell(() => page, "Dos");
  await b.pass(100);
  assert.deepEqual(page.texts, ["Uno\nDos"]);
  await b.pass(5000);
});
