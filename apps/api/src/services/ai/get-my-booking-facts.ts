import { z } from "zod";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { findConversationData } from "../../data/messages/find-conversation.js";
import { findLatestSentQuotation } from "../../data/quotations/find-quotation.js";
import { latestStatusHistoryData } from "../../data/booking-requests/list-status-history.js";
import { quotationDto } from "../quotations/review-quotation.js";
import { centavosToPesos } from "@event-management/contracts/money";

export const getMyBookingFactInputSchema = z.strictObject({});

export class BookingFactAccessDenied extends Error {
  constructor() {
    super("Booking facts are unavailable");
  }
}

function safeHours(value: string | number | null) {
  if (value === null) return null;
  const result = Number(value);
  if (!Number.isFinite(result) || Math.abs(result) > Number.MAX_SAFE_INTEGER)
    throw new Error("Requested service hours are unavailable");
  return result;
}

export async function getOwnedBookingPlan({
  db,
  customerId,
  conversationId,
}: {
  db: Kysely<DB>;
  customerId: string;
  conversationId: string;
}) {
  const conversation = await findConversationData(db, conversationId);
  if (
    !conversation ||
    conversation.customer_id !== customerId ||
    conversation.guest_identity_id
  )
    throw new BookingFactAccessDenied();
  if (!conversation.booking_request_id) return null;
  const booking = await db
    .selectFrom("booking_requests")
    .select([
      "id",
      "organizer_id",
      "event_type",
      "status",
      "time_zone",
      "budget",
      "notes",
    ])
    .where("id", "=", conversation.booking_request_id)
    .where("customer_id", "=", customerId)
    .where("organizer_id", "=", conversation.organizer_id!)
    .where("submitted_at", "is not", null)
    .executeTakeFirst();
  if (!booking) throw new BookingFactAccessDenied();
  const days = await db
    .selectFrom("event_days as d")
    .leftJoin("event_days_venue as dv", "dv.event_day_id", "d.id")
    .leftJoin("venues as v", (join) =>
      join
        .onRef("v.id", "=", "dv.venue_id")
        .on("v.organizer_id", "=", booking.organizer_id),
    )
    .leftJoin("event_days_package as dp", "dp.event_day_id", "d.id")
    .leftJoin("packages as p", (join) =>
      join
        .onRef("p.id", "=", "dp.package_id")
        .on("p.organizer_id", "=", booking.organizer_id)
        .on((eb) =>
          eb.or([
            eb("p.package_type", "=", "catalog"),
            eb("p.custom_for_booking_request_id", "=", booking.id),
          ]),
        ),
    )
    .select([
      "d.id",
      "d.status",
      "d.guest_count",
      "d.starts_at",
      "d.ends_at",
      "d.setup",
      "d.notes",
      "v.name as venue_name",
      "p.name as package_name",
    ])
    .select(sql<string>`d.event_date::text`.as("date"))
    .where("d.booking_request_id", "=", booking.id)
    .orderBy("d.event_date")
    .orderBy("d.created_at")
    .orderBy("d.id")
    .execute();
  const services = days.length
    ? await db
        .selectFrom("event_days_services as ds")
        .innerJoin("services as s", "s.id", "ds.service_id")
        .select(["ds.event_day_id", "s.name", "ds.requested_hours", "ds.notes"])
        .where(
          "ds.event_day_id",
          "in",
          days.map(({ id }) => id),
        )
        .where("s.organizer_id", "=", booking.organizer_id)
        .orderBy("ds.created_at")
        .orderBy("ds.id")
        .execute()
    : [];
  return { booking, days, services };
}

export async function getLatestQuotationService({
  db,
  customerId,
  conversationId,
  abortSignal,
}: {
  db: Kysely<DB>;
  customerId: string;
  conversationId: string;
  abortSignal?: AbortSignal;
}) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .execute(async (trx) => {
      abortSignal?.throwIfAborted();
      const plan = await getOwnedBookingPlan({
        db: trx,
        customerId,
        conversationId,
      });
      if (!plan) return { status: "no_linked_request" as const };
      const quotations = [];
      for (const day of plan.days) {
        const quote = await findLatestSentQuotation(trx, day.id);
        abortSignal?.throwIfAborted();
        if (
          quote &&
          quote.booking_request_id === plan.booking.id &&
          quote.event_day_id === day.id
        ) {
          const offer = quotationDto(quote);
          quotations.push({
            date: day.date,
            quotation: {
              version: offer.version,
              currency: offer.currency,
              sentAt: offer.sentAt,
              terms: offer.terms,
              totalAmountPesos: centavosToPesos(offer.totalAmountMinor),
              items: offer.items.map((item) => ({
                type: item.type,
                name: item.name,
                description: item.description,
                amountPesos: centavosToPesos(item.amountMinor),
              })),
            },
          });
        }
      }
      return quotations.length
        ? { status: "found" as const, quotations }
        : { status: "no_sent_quotation" as const };
    });
}

export async function getBookingDetailsService({
  db,
  customerId,
  conversationId,
  abortSignal,
}: {
  db: Kysely<DB>;
  customerId: string;
  conversationId: string;
  abortSignal?: AbortSignal;
}) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .execute(async (trx) => {
      abortSignal?.throwIfAborted();
      const plan = await getOwnedBookingPlan({
        db: trx,
        customerId,
        conversationId,
      });
      if (!plan) return { status: "no_linked_request" as const };
      const latest = await latestStatusHistoryData(trx, plan.booking.id);
      abortSignal?.throwIfAborted();
      return {
        status: "found" as const,
        bookingRequest: {
          eventType: plan.booking.event_type,
          status: plan.booking.status,
          timeZone: plan.booking.time_zone,
          budget: plan.booking.budget,
          notes: plan.booking.notes,
          eventDays: plan.days.map(
            ({
              id,
              date,
              status,
              guest_count,
              starts_at,
              ends_at,
              setup,
              notes,
              venue_name,
              package_name,
            }) => ({
              date,
              status,
              guestCount: guest_count,
              startsAt: starts_at?.toISOString() ?? null,
              endsAt: ends_at?.toISOString() ?? null,
              setup,
              notes,
              venueName: venue_name,
              packageName: package_name,
              services: plan.services
                .filter((s) => s.event_day_id === id)
                .map(({ name, requested_hours, notes }) => ({
                  name,
                  requestedHours: safeHours(requested_hours),
                  notes,
                })),
            }),
          ),
        },
        latestChange: latest
          ? {
              status: latest.status,
              reason: latest.reason,
              createdAt: latest.created_at.toISOString(),
            }
          : null,
      };
    });
}
export type LatestQuotationResult = Awaited<
  ReturnType<typeof getLatestQuotationService>
>;
export type BookingDetailsResult = Awaited<
  ReturnType<typeof getBookingDetailsService>
>;
