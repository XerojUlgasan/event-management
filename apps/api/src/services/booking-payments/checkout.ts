import {
  MIN_CHECKOUT_WINDOW_MS,
  type BookingCheckout,
} from "@event-management/contracts/quotations";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import {
  createXenditSession,
  isXenditCheckoutConfigured,
  XenditRequestError,
} from "../organizer-subscriptions/xendit.js";
import { bookingQuotationDto } from "../quotations/booking-quotation.js";
import { releasePaymentHoldsData } from "../../data/venue-reservations/release-venue-slots.js";
import { venueSlotRulesEnabled } from "../../utils/venue-slot-rules.js";
import {
  customerSlotFailure,
  reserveBookingSlots,
  slotTransaction,
} from "../venue-reservations/booking-slots.js";
import { CHECKOUT_LIFETIME_MS } from "./deadline.js";
import { reconcileBookingCheckouts } from "./fulfill.js";

const unavailable = () =>
  serviceError(
    "Online payment is unavailable right now. Try again later.",
    503,
  );

const processing = () =>
  serviceError(
    "A payment is already being processed. Check again in a few minutes.",
    409,
  );

const lockBooking = (trx: Transaction<DB>, bookingId: string) =>
  trx
    .selectFrom("booking_requests")
    .select("id")
    .where("id", "=", bookingId)
    .forUpdate()
    .executeTakeFirstOrThrow();

export async function startBookingCheckout(
  db: Kysely<DB>,
  quotationId: string,
  actor: string,
) {
  const owned = await db
    .selectFrom("booking_quotations as q")
    .innerJoin("booking_requests as b", "b.id", "q.booking_request_id")
    .select(["b.id as bookingId", "b.organizer_id"])
    .where("q.id", "=", quotationId)
    .where("q.status", "!=", "draft")
    .where("b.customer_id", "=", actor)
    .where("b.submitted_at", "is not", null)
    .executeTakeFirst();

  if (!owned) return serviceError("Quotation not found", 404);

  if (!isXenditCheckoutConfigured()) return unavailable();

  await reconcileBookingCheckouts(db, owned.bookingId);

  // Commit the reference before asking the provider, so a callback can find it
  // even if the response is lost.
  const enabled = venueSlotRulesEnabled();

  const reservation = await slotTransaction(
    db,
    customerSlotFailure,
    async (trx) => {
      await lockBooking(trx, owned.bookingId);

      if (enabled)
        await trx
          .selectFrom("event_days")
          .select("id")
          .where("booking_request_id", "=", owned.bookingId)
          .where("status", "in", ["requested", "scheduled"])
          .orderBy("id")
          .forUpdate()
          .execute();

      await trx
        .selectFrom("booking_quotations")
        .select("id")
        .where("id", "=", quotationId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      // An open checkout can be resumed when too little time is left for a
      // new one. Every other condition for paying still applies.
      const resumable =
        enabled &&
        (await trx
          .selectFrom("booking_payments")
          .select("id")
          .where("booking_quotation_id", "=", quotationId)
          .where("status", "=", "pending")
          .where("checkout_url", "is not", null)
          .where("checkout_expires_at", ">", new Date())
          .executeTakeFirst());
      const quote = await bookingQuotationDto(
        trx,
        quotationId,
        resumable ? { minCheckoutWindowMs: 1 } : {},
      );

      if ((quote?.payment.venueUnavailableMinor ?? 0) > 0)
        return serviceError(
          "We received your payment, but this venue is no longer available at this time. Contact the organizer before paying again.",
          409,
        );

      if (!quote?.payment.canPay || !quote.expiresAt) {
        const closing =
          quote?.expiresAt &&
          Date.parse(quote.expiresAt) - Date.now() < MIN_CHECKOUT_WINDOW_MS;

        return serviceError(
          closing
            ? "This quotation expires too soon to start a payment. Ask the organizer for a new one."
            : "This quotation has no down payment to pay right now",
          409,
        );
      }

      const pending = await trx
        .selectFrom("booking_payments")
        .selectAll()
        .where("booking_quotation_id", "=", quotationId)
        .where("status", "=", "pending")
        .executeTakeFirst();

      if (pending) {
        const live = pending.checkout_expires_at.getTime() > Date.now();

        if (live && pending.checkout_url) {
          if (enabled)
            await reserveBookingSlots(
              trx,
              owned.organizer_id,
              owned.bookingId,
              {
                state: "held",
                paymentId: pending.id,
                deadline: pending.checkout_expires_at,
              },
            );

          return { kind: "reuse", payment: pending } as const;
        }

        // Only the provider can close a session it created.
        if (live || pending.xendit_session_id) return processing();

        // The create call never returned a session, and its window has passed.
        await trx
          .updateTable("booking_payments")
          .set({ status: "expired" })
          .where("id", "=", pending.id)
          .execute();

        await releasePaymentHoldsData(trx, pending.id, "checkout_expired");
      }

      const payment = await trx
        .insertInto("booking_payments")
        .values({
          organizer_id: owned.organizer_id,
          booking_request_id: owned.bookingId,
          booking_quotation_id: quotationId,
          amount_minor: String(quote.payment.dueMinor),
          currency: quote.currency,
          checkout_expires_at: new Date(
            Math.min(
              Date.now() + CHECKOUT_LIFETIME_MS,
              Date.parse(quote.expiresAt),
            ),
          ),
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      if (enabled)
        await reserveBookingSlots(trx, owned.organizer_id, owned.bookingId, {
          state: "held",
          paymentId: payment.id,
          deadline: payment.checkout_expires_at,
        });

      return { kind: "create", payment } as const;
    },
  );

  if ("message" in reservation) return reservation;

  const { payment } = reservation;

  if (reservation.kind === "reuse")
    return {
      checkoutUrl: payment.checkout_url!,
      expiresAt: payment.checkout_expires_at.toISOString(),
    } satisfies BookingCheckout;

  const conversation = await db
    .selectFrom("conversations")
    .select("id")
    .where("booking_request_id", "=", owned.bookingId)
    .executeTakeFirst();
  let session;

  try {
    session = await createXenditSession(
      {
        id: payment.id,
        amount_centavos: Number(payment.amount_minor),
        currency: payment.currency,
        checkout_expires_at: payment.checkout_expires_at,
      },
      // Returning here proves nothing. The page reads the recorded payment.
      conversation
        ? `/app/messages?conversation=${conversation.id}&quotation=${quotationId}`
        : `/app/events?bookingRequest=${owned.bookingId}`,
      "SALIKHA booking down payment",
    );
  } catch (error) {
    // Xendit refused the request, so no session exists that could take money.
    if (
      error instanceof XenditRequestError &&
      [400, 401, 403, 404, 422].includes(error.status)
    )
      await db.transaction().execute(async (trx) => {
        if (enabled) await lockBooking(trx, owned.bookingId);

        await trx
          .updateTable("booking_payments")
          .set({ status: "canceled" })
          .where("id", "=", payment.id)
          .where("status", "=", "pending")
          .execute();
        await releasePaymentHoldsData(trx, payment.id, "checkout_rejected");
      });

    console.error("Could not create booking checkout");

    return unavailable();
  }

  if (
    session.reference_id !== payment.id ||
    session.amount !== Number(payment.amount_minor) / 100 ||
    session.currency !== payment.currency ||
    session.status !== "ACTIVE" ||
    !session.payment_link_url
  )
    return unavailable();

  // Do not expose a checkout that can accept money beyond its promised hold.
  // Retain its ID so reconciliation can confirm the provider has ended it.
  const overrunMs = +session.expires_at - +payment.checkout_expires_at;

  if (enabled && overrunMs >= 1_000) {
    await db
      .updateTable("booking_payments")
      .set({
        xendit_session_id: session.payment_session_id,
        xendit_business_id: session.business_id,
      })
      .where("id", "=", payment.id)
      .where("status", "=", "pending")
      .execute();

    return unavailable();
  }

  // Xendit may round to a whole second. Never show more than the promised hold.
  const expiresAt =
    enabled && overrunMs > 0 ? payment.checkout_expires_at : session.expires_at;
  const saved = await db
    .updateTable("booking_payments")
    .set({
      xendit_session_id: session.payment_session_id,
      xendit_business_id: session.business_id,
      checkout_url: session.payment_link_url,
      checkout_expires_at: expiresAt,
    })
    .where("id", "=", payment.id)
    .where("status", "=", "pending")
    .executeTakeFirst();

  if (!saved.numUpdatedRows) return processing();

  return {
    checkoutUrl: session.payment_link_url,
    expiresAt: expiresAt.toISOString(),
  } satisfies BookingCheckout;
}
