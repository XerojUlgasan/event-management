import { sql, type Kysely } from "kysely";
import type { DB, Json } from "../../db/types.js";

function object(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function firstText(...values: unknown[]) {
  return values
    .find(
      (value): value is string =>
        typeof value === "string" && value.trim() !== "",
    )
    ?.trim();
}

function dateTime(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
  )
    return null;

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
}

export async function recordXenditWebhook(
  db: Kysely<DB>,
  payload: Record<string, unknown>,
  rawBody: string,
) {
  const data = object(payload.data);
  const sessionEvent =
    payload.event === "payment_session.completed" ||
    payload.event === "payment_session.expired" ||
    payload.event === "payment_session.canceled";
  const body = sql<Json>`${rawBody}::jsonb`;
  // Payment Session's outer created value describes the delivery attempt and can change on retry.
  const replayBody = sessionEvent ? sql`(${body} - 'created')` : body;

  const key = sql<string>`encode(sha256(convert_to(${replayBody}::text, 'UTF8')), 'hex')`;

  await db
    .insertInto("xendit_webhook_events")
    .values({
      event_type:
        firstText(
          payload.event,
          payload.event_type,
          payload.type,
          payload.status,
        ) ?? "unknown",
      resource_id:
        firstText(
          data?.payment_session_id,
          data?.refund_id,
          data?.payout_id,
          data?.payment_id,
          data?.payment_token_id,
          data?.payment_request_id,
          data?.id,
          payload.id,
          payload.payment_id,
          payload.refund_id,
          payload.payout_id,
        ) ?? null,
      occurred_at: dateTime(sessionEvent ? data?.updated : payload.paid_at),
      dedupe_key: key,
      payload: body,
    })
    .onConflict((conflict) => conflict.column("dedupe_key").doNothing())
    .execute();

  return db
    .selectFrom("xendit_webhook_events")
    .select("id")
    .where("dedupe_key", "=", key)
    .executeTakeFirstOrThrow();
}
