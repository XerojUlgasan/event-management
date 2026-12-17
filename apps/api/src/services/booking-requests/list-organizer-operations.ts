import { eventScopeSchema } from "@event-management/contracts/inquiry-confirmation";
import { z } from "@hono/zod-openapi";
import { createPage } from "@event-management/contracts/pagination";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { eventPreparationEligible } from "../../data/booking-requests/event-preparation.js";
import {
  encodePageCursor,
  parsePageCursor,
  postgresTimestampSchema,
} from "../../utils/pagination.js";

import { keysetPredicate, utcTimestampSql } from "../../utils/sql-page.js";
import { quotationItems } from "../quotations/quotation-context.js";

const quotationCursor = z.object({
  createdAt: postgresTimestampSchema,
  id: z.uuid(),
});

const contactName = sql<
  string | null
>`b.inquiry_details #>> '{contact,name}'`.as("contactName");

function organizerQuotations(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom("quotations as q")
    .innerJoin("booking_requests as b", "b.id", "q.booking_request_id")
    .where("b.organizer_id", "=", organizerId)
    .where("b.submitted_at", "is not", null)
    .select([
      "q.id",
      "b.id as inquiryId",
      "b.event_type as eventType",
      contactName,
      "q.version",
      "q.status",
      "q.total_amount_minor as amountMinor",
      "q.currency",
      "q.sent_at as sentAt",
    ]);
}

function serializeSentAt<T extends { sentAt: Date | null }>({
  sentAt,
  ...row
}: T) {
  return { ...row, sentAt: sentAt?.toISOString() ?? null };
}

export async function listOrganizerQuotationsService(
  db: Kysely<DB>,
  organizerId: string,
  input: { limit: number; cursor?: string },
) {
  const scope = `organizer-quotations:${organizerId}`;
  const position = parsePageCursor(input.cursor, quotationCursor, scope);
  let query = organizerQuotations(db, organizerId).select(
    utcTimestampSql("q.created_at").as("cursor_created_at"),
  );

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
    quotations: page.items.map(({ cursor_created_at: _, ...row }) =>
      serializeSentAt(row),
    ),
    nextCursor: page.nextCursor,
  };
}

export async function getOrganizerQuotationService(
  db: Kysely<DB>,
  organizerId: string,
  id: string,
) {
  const row = await organizerQuotations(db, organizerId)
    .leftJoin("conversations as c", (join) =>
      join
        .onRef("c.booking_request_id", "=", "b.id")
        .onRef("c.organizer_id", "=", "b.organizer_id"),
    )
    .leftJoin("quotations as previous", (join) =>
      join
        .onRef("previous.id", "=", "q.previous_quotation_id")
        .onRef("previous.booking_request_id", "=", "b.id"),
    )
    .where("q.id", "=", id)
    .select([
      "c.id as conversationId",
      "q.base_amount_minor as baseAmountMinor",
      "q.revision_reason as revisionReason",
      "q.superseded_at as supersededAt",
      "previous.version as previousVersion",
      "q.items",
      "q.event_scope",
    ])
    .executeTakeFirst();

  if (!row) return null;

  const { items, supersededAt, event_scope, ...summary } = row;

  return {
    ...serializeSentAt(summary),
    supersededAt: supersededAt?.toISOString() ?? null,
    scope: event_scope == null ? null : eventScopeSchema.parse(event_scope),
    items: quotationItems(items).map((item) => {
      if (item.type) return item;

      const { id, description, direction, amountMinor, eventDayId } = item;

      return { id, description, direction, amountMinor, eventDayId };
    }),
  };
}

export async function listOrganizerScheduleService(
  db: Kysely<DB>,
  organizerId: string,
  month: string,
) {
  const rows = await db
    .selectFrom("event_days as e")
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
      contactName,
      "e.status",
      eventPreparationEligible.as("canPrepare"),
    ])
    .$narrowType<{ startsAt: Date; endsAt: Date }>()
    .orderBy("e.day", "asc")
    .orderBy("e.starts_at", "asc")
    .execute();

  return rows.map((row) => ({
    ...row,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
  }));
}
