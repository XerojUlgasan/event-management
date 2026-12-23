import { createPage } from "@event-management/contracts/pagination";
import { quotationExpirationReasonSchema } from "@event-management/contracts/quotations";
import { z } from "@hono/zod-openapi";
import { sql, type Kysely } from "kysely";
import { mapQuotationItem } from "../../data/quotations/find-quotation.js";
import { bookingQuotationDto } from "../quotations/booking-quotation.js";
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
    .selectFrom("booking_quotations as q")
    .innerJoin("booking_requests as b", "b.id", "q.booking_request_id")
    .select([
      "q.id",
      "b.id as inquiryId",
      sql<string>`(select event_day_id from event_days_quotations where booking_quotation_id=q.id order by day_snapshot->>'eventDate',id limit 1)`.as(
        "eventDayId",
      ),
      sql<string>`(select min(day_snapshot->>'eventDate') from event_days_quotations where booking_quotation_id=q.id)`.as(
        "eventDate",
      ),
      "b.event_type as eventType",
      "b.contact_name as contactName",
      "q.version",
      "q.status",
      "q.currency",
      "q.sent_at as sentAt",
      "q.expired_at as expiredAt",
      "q.expiration_reason as expirationReason",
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

  // Fetch prices for the page together. A list doesn't need full plan comparisons.
  const totals = new Map<string, bigint>();

  if (page.items.length) {
    const lines = await db
      .selectFrom("event_days_quotations_items as line")
      .innerJoin("event_days_quotations as day", "day.id", "line.quotation_id")
      .selectAll("line")
      .select("day.booking_quotation_id")
      .where(
        "day.booking_quotation_id",
        "in",
        page.items.map((q) => q.id),
      )
      .execute();

    for (const line of lines) {
      const id = line.booking_quotation_id;
      const item = mapQuotationItem(line);
      totals.set(
        id,
        (totals.get(id) ?? 0n) +
          BigInt(item.amountMinor) * (item.type === "discount" ? -1n : 1n),
      );
    }
  }

  const quotations = page.items.map(
    ({
      cursor_created_at: _,
      sentAt,
      expiredAt,
      expirationReason,
      status,
      ...row
    }) => {
      if (status === "draft")
        throw new Error(
          "Draft quotations must not appear in organizer history",
        );

      const amountMinor = Number(totals.get(row.id));

      if (!Number.isSafeInteger(amountMinor) || amountMinor < 0)
        throw new Error("Invalid quotation total");

      return {
        ...row,
        status,
        amountMinor,
        sentAt: sentAt?.toISOString() ?? null,
        expiredAt: expiredAt?.toISOString() ?? null,
        expirationReason:
          expirationReason === null
            ? null
            : quotationExpirationReasonSchema.parse(expirationReason),
      };
    },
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
  if (row.status === "draft")
    throw new Error("Draft quotations must not appear in organizer history");

  const quote = await bookingQuotationDto(db, id);

  if (!quote) return null;

  const previous = quote.previousQuotationId
    ? await db
        .selectFrom("booking_quotations")
        .select("version")
        .where("id", "=", quote.previousQuotationId)
        .executeTakeFirst()
    : null;
  const message = await db
    .selectFrom("messages")
    .select("conversation_id")
    .where("quotation_id", "=", id)
    .executeTakeFirst();

  return {
    ...row,
    status: quote.status,
    sentAt: row.sentAt?.toISOString() ?? null,
    amountMinor: quote.totalAmountMinor,
    conversationId: message?.conversation_id ?? null,
    previousVersion: previous?.version ?? null,
    supersededAt: quote.supersededAt,
    expiredAt: quote.expiredAt,
    expirationReason: quote.expirationReason,
    days: quote.days,
  };
}
