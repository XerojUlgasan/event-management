import { createPage } from "@event-management/contracts/pagination";
import { z } from "@hono/zod-openapi";
import { sql, type Kysely } from "kysely";
import { findQuoteData } from "../../data/quotations/find-quotation.js";
import type { DB } from "../../db/types.js";
import {
  encodePageCursor,
  parsePageCursor,
  postgresTimestampSchema,
} from "../../utils/pagination.js";
import { keysetPredicate, utcTimestampSql } from "../../utils/sql-page.js";

const positionSchema = z.object({
  createdAt: postgresTimestampSchema,
  id: z.uuid(),
});

function query(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom("event_days_quotations as q")
    .innerJoin("event_days as d", "d.id", "q.event_day_id")
    .innerJoin("booking_requests as b", "b.id", "d.booking_request_id")
    .select([
      "q.id",
      "b.id as inquiryId",
      "d.id as eventDayId",
      sql<string>`d.event_date::text`.as("eventDate"),
      "b.event_type as eventType",
      "b.contact_name as contactName",
      "q.version",
      "q.status",
      "q.currency",
      "q.sent_at as sentAt",
    ])
    .where("b.organizer_id", "=", organizerId)
    .where("b.submitted_at", "is not", null)
    .where("q.status", "!=", "draft");
}

export async function listOrganizerQuotationsService(
  db: Kysely<DB>,
  organizerId: string,
  input: { limit: number; cursor?: string },
) {
  const scope = `organizer-quotations:${organizerId}`;
  const position = parsePageCursor(input.cursor, positionSchema, scope);
  let q = query(db, organizerId).select(
    utcTimestampSql("q.created_at").as("cursor_created_at"),
  );

  if (position)
    q = q.where(
      keysetPredicate(
        "q.created_at",
        "q.id",
        position.createdAt,
        position.id,
        "<",
      ),
    );

  const rows = await q
    .orderBy("q.created_at", "desc")
    .orderBy("q.id", "desc")
    .limit(input.limit + 1)
    .execute();

  const page = createPage(rows, input.limit, (row) =>
    encodePageCursor(scope, { createdAt: row.cursor_created_at, id: row.id }),
  );

  const quotations = await Promise.all(
    page.items.map(async ({ cursor_created_at: _, sentAt, ...row }) => {
      const quote = await findQuoteData(db, row.id);

      if (!quote) throw new Error("Quotation not found while listing");

      return {
        ...row,
        amountMinor: quote.total_amount_minor,
        sentAt: sentAt?.toISOString() ?? null,
      };
    }),
  );

  return { quotations, nextCursor: page.nextCursor };
}

export async function getOrganizerQuotationService(
  db: Kysely<DB>,
  organizerId: string,
  id: string,
) {
  const row = await query(db, organizerId)
    .where("q.id", "=", id)
    .executeTakeFirst();

  if (!row) return null;

  const quote = await findQuoteData(db, id);

  if (!quote) return null;

  const previous = quote.previous_quotation_id
    ? await db
        .selectFrom("event_days_quotations")
        .select("version")
        .where("id", "=", quote.previous_quotation_id)
        .executeTakeFirst()
    : null;
  const message = await db
    .selectFrom("messages")
    .select("conversation_id")
    .where("quotation_id", "=", id)
    .executeTakeFirst();

  return {
    ...row,
    sentAt: row.sentAt?.toISOString() ?? null,
    amountMinor: quote.total_amount_minor,
    conversationId: message?.conversation_id ?? null,
    previousVersion: previous?.version ?? null,
    revisionReason: quote.revision_reason,
    supersededAt: quote.superseded_at?.toISOString() ?? null,
    items: quote.items,
  };
}
