import { quotationHasExpired } from "@event-management/contracts/quotations";
import { createPage } from "@event-management/contracts/pagination";
import { z } from "@hono/zod-openapi";
import { sql, type Kysely } from "kysely";
import { mapQuotationItem } from "../../data/quotations/find-quotation.js";
import { bookingQuotationDto } from "../quotations/booking-quotation.js";
import { quotationDeadline } from "../booking-payments/deadline.js";
import { reconcileBookingCheckouts } from "../booking-payments/fulfill.js";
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

function issued(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom("booking_quotations as q")
    .innerJoin("booking_requests as b", "b.id", "q.booking_request_id")
    .where("b.organizer_id", "=", organizerId)
    .where("b.submitted_at", "is not", null)
    .where("q.status", "!=", "draft");
}

function query(db: Kysely<DB>, organizerId: string) {
  return issued(db, organizerId)
    .innerJoinLateral(
      (eb) =>
        eb
          .selectFrom("event_days_quotations")
          .select([
            "event_day_id",
            sql<string>`day_snapshot->>'eventDate'`.as("eventDate"),
            sql<number>`count(*) over ()::int`.as("dayCount"),
          ])
          .whereRef("booking_quotation_id", "=", "q.id")
          .orderBy("eventDate")
          .orderBy("id")
          .limit(1)
          .as("first"),
      (join) => join.onTrue(),
    )
    .select([
      "q.id",
      "b.id as inquiryId",
      "first.event_day_id as eventDayId",
      "first.eventDate",
      "first.dayCount",
      "b.event_type as eventType",
      "b.contact_name as contactName",
      "q.version",
      "q.status",
      "q.currency",
      "q.sent_at as sentAt",
      "q.expired_at as expiredAt",
    ]);
}

export async function listOrganizerQuotationsService(
  db: Kysely<DB>,
  organizerId: string,
  input: { limit: number; cursor?: string },
) {
  const scope = `organizer-quotations:${organizerId}`;
  const position = parsePageCursor(input.cursor, positionSchema, scope);
  // Page the latest issued version of each booking before expanding its history.
  const latest = issued(db, organizerId)
    .distinctOn("q.booking_request_id")
    .select(["q.booking_request_id", "q.created_at", "q.id"])
    .orderBy("q.booking_request_id")
    .orderBy("q.version", "desc");
  const bookings = db
    .selectFrom(latest.as("latest"))
    .selectAll()
    .select(sql<number>`count(*) over ()::int`.as("totalBookings"));
  let q = db
    .selectFrom(bookings.as("q"))
    .selectAll()
    .select(utcTimestampSql("q.created_at").as("cursor_created_at"));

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

  if (!page.items.length)
    return { quotations: [], nextCursor: null, totalBookings: 0 };

  const ids = page.items.map((row) => row.booking_request_id);

  const versions = await query(db, organizerId)
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom("booking_payments as pending")
          .select(["pending.checkout_expires_at", "pending.xendit_session_id"])
          .whereRef("pending.booking_request_id", "=", "b.id")
          .whereRef("pending.booking_quotation_id", "=", "q.id")
          .where("pending.status", "=", "pending")
          .as("checkout"),
      (join) => join.onTrue(),
    )
    .select([
      "q.expiry_days",
      "q.customer_response",
      "q.withdrawn_at",
      "q.down_payment_required",
      "q.down_payment_minor",
      "checkout.checkout_expires_at",
      "checkout.xendit_session_id",
    ])
    .select((eb) => [
      eb
        .selectFrom("booking_payments as paid")
        .select((payment) =>
          payment.fn.sum<string>("paid.amount_minor").as("sum"),
        )
        .whereRef("paid.booking_request_id", "=", "b.id")
        .whereRef("paid.booking_quotation_id", "=", "q.id")
        .where("paid.status", "=", "paid")
        .where("paid.review_reason", "is", null)
        .as("paidMinor"),
      eb
        .selectFrom("booking_quotation_credits as credit")
        .select((credit) =>
          credit.fn.sum<string>("credit.amount_minor").as("sum"),
        )
        .whereRef("credit.booking_quotation_id", "=", "q.id")
        .as("appliedCreditMinor"),
    ])
    .where("q.booking_request_id", "in", ids)
    .orderBy(sql`array_position(${ids}::uuid[], q.booking_request_id)`)
    .orderBy("q.version", "desc")
    .execute();

  // Fetch prices for the page together. A list doesn't need full plan comparisons.
  const totals = new Map<string, bigint>();

  if (versions.length) {
    const lines = await db
      .selectFrom("event_days_quotations_items as line")
      .innerJoin("event_days_quotations as day", "day.id", "line.quotation_id")
      .selectAll("line")
      .select("day.booking_quotation_id")
      .where(
        "day.booking_quotation_id",
        "in",
        versions.map((q) => q.id),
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

  const quotations = versions.map(
    ({
      sentAt,
      expiredAt,
      status,
      expiry_days,
      customer_response,
      withdrawn_at,
      down_payment_required,
      down_payment_minor,
      checkout_expires_at,
      xendit_session_id,
      paidMinor,
      appliedCreditMinor,
      ...row
    }) => {
      if (status === "draft")
        throw new Error(
          "Draft quotations must not appear in organizer history",
        );

      const amountMinor = Number(totals.get(row.id));

      if (!Number.isSafeInteger(amountMinor) || amountMinor < 0)
        throw new Error("Invalid quotation total");

      const deadline = quotationDeadline({ sent_at: sentAt, expiry_days });
      const expiresAt = deadline?.toISOString() ?? null;
      // A local reservation can delay expiry until its window ends. A stored
      // provider session stays pending until reconciliation records its outcome.
      const cutoff = Math.max(
        deadline?.getTime() ?? 0,
        customer_response === "accepted"
          ? (checkout_expires_at?.getTime() ?? 0)
          : 0,
      );
      const expires = quotationHasExpired(
        {
          status,
          expiresAt,
          customerResponse: customer_response,
          withdrawnAt: withdrawn_at?.toISOString() ?? null,
          payment: {
            required: down_payment_required,
            dueMinor: Math.max(
              0,
              Number(down_payment_minor) -
                Number(paidMinor) -
                Number(appliedCreditMinor),
            ),
            pendingCheckout: xendit_session_id !== null,
          },
        },
        cutoff,
      );

      return {
        ...row,
        status,
        displayExpiresAt: expires ? new Date(cutoff).toISOString() : null,
        amountMinor,
        sentAt: sentAt?.toISOString() ?? null,
        expiredAt: expiredAt?.toISOString() ?? null,
      };
    },
  );

  return {
    quotations,
    nextCursor: page.nextCursor,
    totalBookings: page.items[0].totalBookings,
  };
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

  if (row.status === "sent")
    await reconcileBookingCheckouts(db, row.inquiryId, id);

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
    expiresAt: quote.expiresAt,
    customerResponse: quote.customerResponse,
    withdrawnAt: quote.withdrawnAt,
    downPaymentMinor: quote.downPaymentMinor,
    payment: quote.payment,
    days: quote.days,
  };
}
