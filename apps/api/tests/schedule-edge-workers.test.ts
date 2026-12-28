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

  const secrets = calls.find(({ sql }) =>
    sql.includes("delete from vault.secrets"),
  );

  assert.deepEqual(secrets?.params, [
    [
      "clemora_catalog_index_worker",
      "clemora_catalog_index_worker_signing",
      "clemora_image_message_worker_signing",
      "clemora_supporting_document_worker_signing",
    ],
  ]);
  assert.equal(calls[0]?.sql, "begin");
  assert.equal(calls.at(-1)?.sql, "commit");
});
