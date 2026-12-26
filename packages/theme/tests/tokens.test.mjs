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

const emailColorTokens = {
  line: "--border-subtle",
  schedulePine: "--accent",
  statusDangerDark: "--status-danger-text",
  statusInfoText: "--status-info-text",
  statusSuccessDark: "--status-success-text",
  statusWarningDark: "--status-warning-text",
  surfaceBase: "--surface-base",
  surfaceSubtle: "--surface-subtle",
  textMuted: "--text-muted",
  textPrimary: "--text-primary",
};

test("email colors match semantic theme tokens", () => {
  assert.deepEqual(
    Object.keys(themeColors).sort(),
    Object.keys(emailColorTokens).sort(),
  );

  for (const [key, value] of Object.entries(themeColors)) {
    const name = emailColorTokens[key];

    assert.equal(value, cssValue(name), name);
  }
});
