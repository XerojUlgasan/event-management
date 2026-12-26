import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { themeColors } from "../src/tokens.ts";

const css = readFileSync(new URL("../src/theme.css", import.meta.url), "utf8");

function cssValue(name) {
  const found = [
    ...css.matchAll(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "gm")),
  ];
  assert.equal(found.length, 1, `${name} must be defined once in theme.css`);

  const value = found[0][1].trim();
  const alias = /^var\((--[\w-]+)\)$/.exec(value);

  return alias ? cssValue(alias[1]) : value;
}

test("colour tokens match theme.css", () => {
  assert.ok(Object.keys(themeColors).length > 0);

  for (const [key, value] of Object.entries(themeColors)) {
    const name = `--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

    assert.equal(value, cssValue(name), name);
  }
});
