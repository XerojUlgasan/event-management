import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./check-impact.mjs", import.meta.url));
const search = {
  direct: "Traced form submit to the name validator",
  indirect: "Invalid submissions do not reach storage",
  parallel: "Found separate validation in the importer",
};
const target = {
  area: "Form",
  source: "form.ts / submit",
  effect: "Reject empty names",
  action: "change",
  check: "Empty name blocks submit",
};
const consumer = {
  ...target,
  area: "Import",
  source: "import.ts / validate",
  action: "verify",
  notice: "Told user the importer also validates names",
  check: "Empty name rejects row",
};
const map = [target, consumer];
const results = [
  { area: "Form", status: "passed", evidence: "Form test blocked submit" },
  { area: "Import", status: "passed", evidence: "Import test rejected row" },
];

function run(report, ...args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    input: JSON.stringify({ search, ...report }),
    encoding: "utf8",
  });
  assert.ifError(result.error);
  return result;
}

test("a map suffices before changes but completion requires evidence", () => {
  assert.equal(run({ map }, "--before").status, 0);
  assert.equal(run({ map, results }, "--before").status, 1);
  assert.equal(run({ map }).status, 1);
  assert.equal(run({ map, results }).status, 0);
  assert.equal(run({ map: [target], results: [results[0]] }).status, 0);
});

test("even one area requires all three searches before and after edits", () => {
  for (const path of Object.keys(search)) {
    const report = { map: [target], search: { ...search, [path]: " " } };
    const before = run(report, "--before");
    const after = run({ ...report, results: [results[0]] });
    for (const result of [before, after]) {
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes(`${path} search evidence`));
    }
  }
});

test("both phases reject missing investigation, notices and open decisions", () => {
  for (const invalid of [
    [],
    [null],
    [{ ...target, source: " " }],
    [{ ...target, effect: "" }],
    [{ ...target, check: null }],
    [target, { ...consumer, notice: "" }],
    [target, { ...consumer, action: "ask" }],
    [target, { ...consumer, area: " Form " }],
  ]) {
    assert.equal(run({ map: invalid }, "--before").status, 1);
    assert.equal(run({ map: invalid, results }).status, 1);
  }
});

test("each mapped area needs exactly one passing result with evidence", () => {
  const [form, importer] = results;
  for (const invalid of [
    [form],
    [form, importer, importer],
    [form, importer, { ...importer, area: "Export" }],
    [form, { ...importer, evidence: " " }],
    [form, { ...importer, status: "failed" }],
    [form, { ...importer, status: "unverified" }],
  ]) {
    const result = run({ map, results: invalid });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Import|Export/);
  }
});
