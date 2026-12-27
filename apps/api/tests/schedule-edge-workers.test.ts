import assert from "node:assert/strict";
import test from "node:test";
import type { Client } from "pg";
import { scheduleEdgeWorkers } from "../scripts/schedule-edge-workers.js";

test("retired AI schedules are removed in the scheduler transaction", async () => {
  const calls: { sql: string; params?: unknown[] }[] = [];

  const client = {
    async query(sql: string, params?: unknown[]) {
      calls.push({ sql, params });
    },
  } as unknown as Client;

  await scheduleEdgeWorkers(
    client,
    new URL("https://example.test/functions/v1/api"),
  );

  const retired = calls.filter(({ sql }) => sql.includes("cron.unschedule"));

  assert.equal(retired.length, 1);
  assert.deepEqual(retired[0]?.params, [
    [
      "clemora-supporting-documents",
      "clemora-catalog-indexing",
      "clemora-image-messages",
    ],
  ]);
  assert.equal(calls[0]?.sql, "begin");
  assert.equal(calls.at(-1)?.sql, "commit");
});
