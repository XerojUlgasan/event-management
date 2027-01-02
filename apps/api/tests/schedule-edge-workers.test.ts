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

test("only the email schedule waits for a queued job", async () => {
  const schedules: unknown[][] = [];

  const client = {
    async query(sql: string, params?: unknown[]) {
      if (sql.includes("cron.schedule")) schedules.push(params!);
    },
  } as unknown as Client;

  await scheduleEdgeWorkers(
    client,
    new URL("https://example.test/functions/v1/api"),
  );

  const [emails, reminders, venueHolds] = schedules.map(
    ([name, interval, command, url]) => ({
      name,
      interval,
      command: String(command),
      url,
    }),
  );

  assert.equal(schedules.length, 3);
  assert.equal(emails!.name, "clemora-notification-emails");
  assert.equal(emails!.interval, "10 seconds");
  assert.match(
    emails!.command,
    /and exists \(\s+select 1 from public.background_jobs/,
  );
  assert.match(
    emails!.command,
    /status = 'pending' and available_at <= now\(\)/,
  );
  assert.match(emails!.command, /lease_expires_at <= now\(\)/);
  assert.match(emails!.command, /\) as active_jobs\s+\) < 3/);
  assert.equal(reminders!.name, "clemora-subscription-reminders");
  assert.equal(reminders!.interval, "*/15 * * * *");
  assert.equal(
    reminders!.url,
    "https://example.test/functions/v1/api/_internal/subscription-reminders",
  );
  assert.match(
    reminders!.command,
    /clemora_subscription_reminder_worker_signing/,
  );
  assert.match(reminders!.command, /net.http_request_queue/);
  assert.doesNotMatch(reminders!.command, /background_jobs/);
  assert.equal(venueHolds!.name, "clemora-venue-holds");
  assert.equal(venueHolds!.interval, "* * * * *");
  assert.equal(
    venueHolds!.url,
    "https://example.test/functions/v1/api/_internal/venue-holds",
  );
  assert.match(venueHolds!.command, /clemora_venue_hold_worker_signing/);
  assert.match(venueHolds!.command, /net.http_request_queue/);
  assert.doesNotMatch(venueHolds!.command, /background_jobs/);
});
