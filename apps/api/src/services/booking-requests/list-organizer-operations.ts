import { z } from "@hono/zod-openapi";
import { createPage } from "@event-management/contracts/pagination";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import {
  encodePageCursor,
  parsePageCursor,
  postgresTimestampSchema,
} from "../../utils/pagination.js";

import { keysetPredicate, utcTimestampSql } from "../../utils/sql-page.js";

const quotationCursor = z.object({
  createdAt: postgresTimestampSchema,
  id: z.uuid(),
});

export async function listOrganizerQuotationsService(
  db: Kysely<DB>,
  organizerId: string,
  input: { limit: number; cursor?: string },
) {
  const scope = `organizer-quotations:${organizerId}`;
  const position = parsePageCursor(input.cursor, quotationCursor, scope);
  let query = db
    .selectFrom("quotations as q")
    .innerJoin("booking_requests as b", "b.id", "q.booking_request_id")
    .where("b.organizer_id", "=", organizerId)
    .where("b.submitted_at", "is not", null)
    .select([
      "q.id",
      "b.id as inquiryId",
      "b.event_type as eventType",
      "b.contact_name as contactName",
      "q.version",
      "q.status",
      "q.total_amount_minor as amountMinor",
      "q.currency",
    ])
    .select(utcTimestampSql("q.created_at").as("cursor_created_at"));

  if (position)
    query = query.where(
      keysetPredicate(
        "q.created_at",
        "q.id",
        position.createdAt,
        position.id,
        "<",
      ),
    );

  const rows = await query
    .orderBy("q.created_at", "desc")
    .orderBy("q.id", "desc")
    .limit(input.limit + 1)
    .execute();

  const page = createPage(rows, input.limit, ({ id, cursor_created_at }) =>
    encodePageCursor(scope, { createdAt: cursor_created_at, id }),
  );

  return {
    quotations: page.items.map(({ cursor_created_at: _, ...row }) => row),
    nextCursor: page.nextCursor,
  };
}

export async function listOrganizerScheduleService(
  db: Kysely<DB>,
  organizerId: string,
  month: string,
) {
  const rows = await db
    .selectFrom("events_day as e")
    .innerJoin("booking_requests as b", "b.id", "e.booking_request_id")
    .where("b.organizer_id", "=", organizerId)
    .where("b.submitted_at", "is not", null)
    .where("e.status", "=", "scheduled")
    .where("e.day", ">=", sql<Date>`${month}::date`)
    .where("e.day", "<", sql<Date>`${month}::date + interval '1 month'`)
    .select([
      "e.id",
      "b.id as inquiryId",
      sql<string>`e.day::text`.as("day"),
      "e.starts_at as startsAt",
      "e.ends_at as endsAt",
      "b.time_zone as timeZone",
      "b.event_type as eventType",
      "b.contact_name as contactName",
      "e.status",
    ])
    .orderBy("e.day", "asc")
    .orderBy("e.starts_at", "asc")
    .execute();

  return rows.map((row) => ({
    ...row,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
  }));
}
