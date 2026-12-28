// Tests of the colors of the page, and that its files need nothing newer than Safari 16.4.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const page = new URL("../web/", import.meta.url);
const css = readFileSync(new URL("style.css", page), "utf8");

/** The variables of a block. */
const colorsIn = (text) =>
  Object.fromEntries(
    [...text.matchAll(/--([\w-]+):\s*(#[\da-f]+);/gu)].map(
      ([, name, color]) => [name, color],
    ),
  );

const [, first] = /^:root \{(.*?)^\}/msu.exec(css);
const [, second] =
  /@media \(prefers-color-scheme: dark\) \{\s*:root \{(.*?)\}/su.exec(css) ??
  [];
const light = colorsIn(first);
const dark = { ...light, ...colorsIn(second ?? "") };

const luminance = (color) => {
  const hex = color.length === 4 ? color.replaceAll(/[^#]/gu, "$&$&") : color;
  const [r, g, b] = [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

for (const [name, colors] of Object.entries({ light, dark })) {
  test(`what is read has enough contrast, ${name}`, () => {
    for (const [text, back] of [
      ["on", "bg"],
      ["on", "deep"],
      ["on-soft", "bg"],
      ["on-soft", "deep"],
      ["ink", "paper"],
      ["soft", "paper"],
      ["soft", "off"],
      ["link", "paper"],
      ["tomato-text", "paper"],
      ["on", "tomato-fill"],
      ["on-yolk", "yolk"],
    ]) {
      const ratio = contrast(colors[text], colors[back]);
      assert.ok(ratio >= 4.5, `${text} over ${back}: ${ratio.toFixed(2)}`);
    }
  });

  test(`the focus is seen over every color, ${name}`, () => {
    for (const back of ["bg", "deep", "paper", "yolk", "tomato-fill"]) {
      const best = Math.max(
        contrast(colors.ring, colors[back]),
        contrast(colors["ring-out"], colors[back]),
      );
      assert.ok(best >= 3, `${back}: ${best.toFixed(2)}`);
    }
    assert.ok(contrast(colors.ring, colors["ring-out"]) >= 3);
  });
}

test("nothing needs more than Safari 16.4", () => {
  assert.doesNotMatch(css, /light-dark\(|@starting-style|@property/u);
  for (const name of readdirSync(page).filter((one) => one.endsWith(".ts"))) {
    assert.doesNotMatch(
      readFileSync(new URL(name, page), "utf8"),
      /URL\.(?:canParse|parse)\(|Object\.groupBy|Map\.groupBy|withResolvers|AbortSignal\.any|\.(?:union|intersection|difference|isSubsetOf)\(|(?:values|keys|entries)\(\)\s*\.(?:map|filter|toArray|some|every|find)\(/u,
      name,
    );
  }
});
