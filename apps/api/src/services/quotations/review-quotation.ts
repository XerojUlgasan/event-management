import {
  organizerQuotationComparisonSchema,
  quotationSchema,
  type KeepQuotationInput,
} from "@event-management/contracts/quotations";
import type { Kysely } from "kysely";
import {
  findLatestDeliveredQuotation,
  type findQuoteData,
} from "../../data/quotations/find-quotation.js";
import type { Database } from "../../data/quotations/quotation-revision.js";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";

type Quote = NonNullable<Awaited<ReturnType<typeof findQuoteData>>>;

export function quotationDto(row: Quote) {
  return quotationSchema.parse({
    id: row.id,
    eventDayId: row.event_day_id,
    version: row.version,
    currency: row.currency,
    status: row.status,
    terms: row.terms,
    previousQuotationId: row.previous_quotation_id,
    revisionReason: row.revision_reason,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.revision,
    sentAt: row.sent_at?.toISOString(),
    supersededAt: row.superseded_at?.toISOString() ?? null,
    items: row.items,
    totalAmountMinor: row.total_amount_minor,
  });
}

async function comparison(db: Database, eventDayId: string) {
  const quote = await findLatestDeliveredQuotation(db, eventDayId);

  if (!quote) return null;

  const rows = await db
    .selectFrom("event_days_quotation_reviews")
    .selectAll()
    .where("quotation_id", "=", quote.id)
    .orderBy("created_at")
    .orderBy("id")
    .execute();

  return organizerQuotationComparisonSchema.parse({
    eventDayId,
    quotation: quotationDto(quote),
    reviews: rows.map((row) => ({
      id: row.id,
      quotationId: row.quotation_id,
      changeType: row.change_type,
      previousSnapshot: row.previous_snapshot,
      currentSnapshot: row.current_snapshot,
      status: row.status,
      changedBy: row.changed_by,
      reviewedBy: row.reviewed_by,
      reviewedAt: row.reviewed_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
    })),
  });
}

export async function getQuotationComparison(
  db: Kysely<DB>,
  bookingId: string,
  organizerId: string,
  eventDayId: string,
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const day = await trx
        .selectFrom("event_days as d")
        .innerJoin("booking_requests as b", "b.id", "d.booking_request_id")
        .select("d.id")
        .where("d.id", "=", eventDayId)
        .where("b.id", "=", bookingId)
        .where("b.organizer_id", "=", organizerId)
        .where("b.submitted_at", "is not", null)
        .executeTakeFirst();

      if (!day) return serviceError("Event day not found", 404);

      return comparison(trx, eventDayId);
    });
}

export async function keepQuotation(
  db: Kysely<DB>,
  bookingId: string,
  organizerId: string,
  actor: string,
  input: KeepQuotationInput,
) {
  return db.transaction().execute(async (trx) => {
    const booking = await trx
      .selectFrom("booking_requests")
      .select("id")
      .where("id", "=", bookingId)
      .where("organizer_id", "=", organizerId)
      .where("submitted_at", "is not", null)
      .forUpdate()
      .executeTakeFirst();

    if (!booking) return serviceError("Inquiry not found", 404);

    const day = await trx
      .selectFrom("event_days")
      .select("id")
      .where("id", "=", input.eventDayId)
      .where("booking_request_id", "=", bookingId)
      .forUpdate()
      .executeTakeFirst();

    if (!day) return serviceError("Event day not found", 404);

    const quote = await findLatestDeliveredQuotation(trx, day.id);

    if (
      quote?.status !== "sent" ||
      quote.id !== input.quotationId ||
      quote.revision !== input.expectedQuotationUpdatedAt
    )
      return serviceError(
        "The quotation changed. Refresh before keeping it",
        409,
      );

    const pending = await trx
      .selectFrom("event_days_quotation_reviews")
      .select("id")
      .where("quotation_id", "=", quote.id)
      .where("status", "=", "pending")
      .orderBy("id")
      .execute();

    const actual = pending.map(({ id }) => id).sort();

    const expected = [...input.expectedPendingReviewIds].sort();

    if (JSON.stringify(actual) !== JSON.stringify(expected))
      return serviceError(
        "The quotation reviews changed. Refresh before keeping it",
        409,
      );

    if (actual.length)
      await trx
        .updateTable("event_days_quotation_reviews")
        .set({
          status: "no_revision_needed",
          reviewed_by: actor,
          reviewed_at: new Date(),
        })
        .where("id", "in", actual)
        .where("quotation_id", "=", quote.id)
        .where("status", "=", "pending")
        .execute();

    return comparison(trx, day.id);
  });
}
