#!/usr/bin/env node
// Validate the submitted map and evidence. Discovery and chat delivery need review.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

function required(value, field) {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`Missing ${field}`);
  return value.trim();
}

function checkImpact(report, before) {
  if (!Array.isArray(report?.map) || !report.map.length)
    throw new Error("Provide a nonempty impact map");
  for (const path of ["direct", "indirect", "parallel"])
    required(report.search?.[path], `${path} search evidence`);

  const pending = new Set();
  for (const [index, row] of report.map.entries()) {
    const area = required(row?.area, `area in map row ${index + 1}`);
    if (pending.has(area)) throw new Error(`${area}: duplicate map entry`);
    pending.add(area);
    for (const field of ["source", "effect", "check"])
      required(row[field], `${field} for ${area}`);
    if (index > 0) required(row.notice, `user notice for ${area}`);
    if (!["change", "verify", "unaffected"].includes(row.action))
      throw new Error(`${area}: resolve the action with the user first`);
  }
  if (before) {
    if ("results" in report)
      throw new Error("Omit --before when checking results");
    return;
  }

  if (!Array.isArray(report.results))
    throw new Error("Provide results for every mapped area");
  for (const result of report.results) {
    const area = required(result?.area, "area in results");
    if (!pending.delete(area))
      throw new Error(`${area}: unmapped or duplicate result`);
    if (result.status !== "passed")
      throw new Error(`${area}: verification has not passed`);
    required(result.evidence, `evidence for ${area}`);
  }
  if (pending.size)
    throw new Error(`Missing results for ${[...pending].join(", ")}`);
}

try {
  const { values } = parseArgs({ options: { before: { type: "boolean" } } });
  if (process.stdin.isTTY) throw new Error("Supply the JSON report on stdin");
  const report = JSON.parse(readFileSync(0, "utf8"));
  checkImpact(report, values.before);
  console.log(
    `Impact ${values.before ? "map" : "report"} structure OK (${report.map.length} areas).`,
  );
} catch (error) {
  console.error(
    error instanceof SyntaxError ? "Invalid impact JSON" : error.message,
  );
  process.exitCode = 1;
}
