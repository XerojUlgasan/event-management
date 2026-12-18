import { z } from "zod";
import type { Kysely } from "kysely";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";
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

  const days =
    (await listBookingEventDaysData(db, [booking.id])).get(booking.id) ?? [];

  return { booking, days };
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
              date,
              status,
              guestCount,
              startsAt,
              endsAt,
              setup,
              venueName,
              packageName,
              services,
            }) => ({
              date,
              status,
              guestCount,
              startsAt,
              endsAt,
              setup,
              venueName,
              packageName,
              services: services.map(({ name, requestedHours }) => ({
                name,
                requestedHours,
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
