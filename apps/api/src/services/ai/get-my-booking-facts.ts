import { z } from "zod";
import type { Kysely } from "kysely";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";
import type { DB } from "../../db/types.js";
import { findConversationData } from "../../data/messages/find-conversation.js";

import { latestStatusHistoryData } from "../../data/booking-requests/list-status-history.js";
import { bookingQuotationDto } from "../quotations/booking-quotation.js";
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

      const header = await trx
        .selectFrom("booking_quotations")
        .select("id")
        .where("booking_request_id", "=", plan.booking.id)
        .where("status", "=", "sent")
        .executeTakeFirst();
      const offer = header && (await bookingQuotationDto(trx, header.id));
      abortSignal?.throwIfAborted();

      if (!offer) return { status: "no_sent_quotation" as const };

      return {
        status: "found" as const,
        quotation: {
          version: offer.version,
          currency: offer.currency,
          sentAt: offer.sentAt,
          terms: offer.terms,
          expiresAt: offer.expiresAt,
          downPaymentPesos:
            offer.downPaymentMinor === null
              ? null
              : centavosToPesos(offer.downPaymentMinor),
          customerResponse: offer.withdrawnAt
            ? "withdrawn"
            : offer.customerResponse,
          canRespond: offer.canRespond,
          totalAmountPesos: centavosToPesos(offer.totalAmountMinor),
          days: offer.days.map((day) => ({
            date: day.eventDate,
            subtotalPesos: centavosToPesos(day.totalAmountMinor),
            items: day.items.map((item) => ({
              type: item.type,
              name: item.name,
              description: item.description,
              amountPesos: centavosToPesos(item.amountMinor),
            })),
          })),
        },
      };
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

      const dayIds = plan.days.map((day) => day.id);
      const paxRows = dayIds.length
        ? await trx
            .selectFrom("event_days_services")
            .select(["event_day_id", "service_id", "requested_pax"])
            .where("event_day_id", "in", dayIds)
            .execute()
        : [];
      const requestedPax = new Map(
        paxRows.map((row) => [
          `${row.event_day_id}:${row.service_id}`,
          row.requested_pax,
        ]),
      );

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
              services: services.map(
                ({ serviceId, name, requestedHours }) => ({
                  name,
                  requestedHours,
                  requestedPax: requestedPax.get(`${id}:${serviceId}`) ?? null,
                }),
              ),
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
