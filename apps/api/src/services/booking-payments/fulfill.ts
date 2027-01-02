import type { Kysely, Selectable, Transaction } from "kysely";
import type { BookingPayments, DB } from "../../db/types.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import { autoConfirmBooking } from "../organizers/inquiry-confirmation.js";
import {
  getXenditPayment,
  getXenditSession,
} from "../organizer-subscriptions/xendit.js";
import {
  object,
  verifyXenditCapture,
  verifyXenditSessionPayment,
  type ObjectValue,
  type ParsedPaymentEvent,
} from "../organizer-subscriptions/xendit-events.js";
import { quotationDeadline } from "./deadline.js";
import { quotationMoney } from "./summary.js";
import { releasePaymentHoldsData } from "../../data/venue-reservations/release-venue-slots.js";
import { venueSlotRulesEnabled } from "../../utils/venue-slot-rules.js";
import { securePaymentSlots } from "../venue-reservations/booking-slots.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type XenditSession = Awaited<ReturnType<typeof getXenditSession>>;

type ProviderPayment = ObjectValue;

type Evidence =
  | { source: "webhook"; event: ParsedPaymentEvent }
  | { source: "lookup"; session: XenditSession; payment?: ProviderPayment };

export type PreparedBookingEvent = {
  referenceId: string;
  closing: boolean;
  captured: { at: Date; paymentId: string } | null;
};

// Provider I/O happens before the webhook transaction acquires its event lock.
export async function prepareBookingEvent(
  db: Kysely<DB>,
  event: ParsedPaymentEvent,
): Promise<PreparedBookingEvent | null> {
  const row = await db
    .selectFrom("booking_payments")
    .selectAll()
    .where("id", "=", event.referenceId)
    .executeTakeFirst();

  if (!row || row.status === "paid") return null;

  const closing =
    event.event === "payment_session.expired" ||
    event.event === "payment_session.canceled";

  if (closing) {
    const session = await getXenditSession(
      String(event.data.payment_session_id),
    );

    if (
      session.payment_session_id !== event.data.payment_session_id ||
      session.reference_id !== row.id ||
      session.business_id !== event.businessId ||
      session.amount !== Number(row.amount_minor) / 100 ||
      session.currency !== row.currency ||
      (row.xendit_session_id &&
        row.xendit_session_id !== session.payment_session_id) ||
      (row.xendit_business_id && row.xendit_business_id !== session.business_id)
    )
      return null;

    if (session.status !== event.data.status)
      throw new Error("Xendit session end is not yet verifiable");

    return { referenceId: row.id, closing: true, captured: null };
  }

  const captured = await verifyBookingCapture(
    { source: "webhook", event },
    row,
  );

  return captured ? { referenceId: row.id, closing: false, captured } : null;
}

function matchesLookupSession(
  session: XenditSession,
  payment: Selectable<BookingPayments>,
) {
  return (
    session.status !== "ACTIVE" &&
    session.reference_id === payment.id &&
    session.payment_session_id === payment.xendit_session_id &&
    session.business_id === payment.xendit_business_id &&
    session.amount === Number(payment.amount_minor) / 100 &&
    session.currency === payment.currency
  );
}

async function verifyBookingCapture(
  evidence: Evidence,
  row: Selectable<BookingPayments>,
) {
  const expected = {
    referenceId: row.id,
    amount: Number(row.amount_minor) / 100,
    currency: row.currency,
  };

  if (evidence.source === "webhook")
    return verifyXenditCapture(evidence.event, {
      ...expected,
      paymentId: null,
    });

  const { session, payment } = evidence;

  if (!payment) return null;

  return verifyXenditSessionPayment(
    { session, payment },
    {
      ...expected,
      businessId: session.business_id,
    },
  );
}

// Why a captured payment must not authorize the version it was made for.
async function reviewReason(
  trx: Transaction<DB>,
  booking: { id: string; status: string },
  payment: Selectable<BookingPayments>,
  capturedAt: Date,
) {
  const quote = await trx
    .selectFrom("booking_quotations")
    .selectAll()
    .where("id", "=", payment.booking_quotation_id)
    .executeTakeFirstOrThrow();
  const workflow = await trx
    .selectFrom("inquiry_workflows")
    .select("closed_at")
    .where("booking_request_id", "=", booking.id)
    .executeTakeFirst();

  if (["cancelled", "declined"].includes(booking.status) || workflow?.closed_at)
    return "booking_closed";

  if (quote.status === "outdated") return "outdated";

  if (quote.status === "superseded") return "superseded";

  if (quote.withdrawn_at) return "withdrawn";

  // The provider's capture time decides, however late the callback arrives.
  const deadline = quotationDeadline(quote);

  if (deadline && capturedAt.getTime() > deadline.getTime()) return "expired";

  return (await quotationMoney(trx, quote, 0)).dueMinor === 0
    ? "duplicate"
    : null;
}

export async function settleBookingPayment(
  trx: Transaction<DB>,
  evidence: Evidence,
  prepared?: PreparedBookingEvent | null,
): Promise<void> {
  const { referenceId, businessId, session } =
    evidence.source === "lookup"
      ? {
          referenceId: evidence.session.reference_id,
          businessId: evidence.session.business_id,
          session: evidence.session,
        }
      : {
          referenceId: evidence.event.referenceId,
          businessId: evidence.event.businessId,
          session: evidence.event.sessionEvent
            ? evidence.event.data
            : undefined,
        };

  const find = () =>
    trx
      .selectFrom("booking_payments")
      .selectAll()
      .where("id", "=", referenceId);

  const reserved = await find().executeTakeFirst();

  // Subscription references belong to the other handler.
  if (!reserved) return;

  const matches = (payment: Selectable<BookingPayments>) => {
    if (payment.status === "paid") return false;

    if (evidence.source === "lookup")
      return matchesLookupSession(evidence.session, payment);

    return (
      (!payment.xendit_business_id ||
        payment.xendit_business_id === businessId) &&
      (!session ||
        ((!payment.xendit_session_id ||
          payment.xendit_session_id === session.payment_session_id) &&
          session.currency === payment.currency &&
          session.amount === Number(payment.amount_minor) / 100))
    );
  };

  if (!matches(reserved)) return;

  const closing =
    session?.status === "EXPIRED" || session?.status === "CANCELED";

  // Ask the provider before taking the booking lock.
  if (venueSlotRulesEnabled() && evidence.source === "webhook") {
    if (
      !prepared ||
      prepared.referenceId !== reserved.id ||
      prepared.closing !== closing
    )
      return;
  } else if (
    session &&
    closing &&
    !reserved.xendit_session_id &&
    evidence.source === "webhook"
  ) {
    const verified = await getXenditSession(
      session.payment_session_id as string,
    );

    if (
      verified.payment_session_id !== session.payment_session_id ||
      verified.reference_id !== reserved.id ||
      verified.business_id !== businessId ||
      verified.status !== session.status ||
      verified.amount !== session.amount ||
      verified.currency !== session.currency
    )
      return;
  }

  const captured = closing
    ? null
    : venueSlotRulesEnabled() && evidence.source === "webhook"
      ? (prepared?.captured ?? null)
      : await verifyBookingCapture(evidence, reserved);

  if (!closing && !captured) return;

  // Booking first, the same order as sending, answering and confirming.
  const booking = await trx
    .selectFrom("booking_requests")
    .select(["id", "status", "customer_id"])
    .where("id", "=", reserved.booking_request_id)
    .forUpdate()
    .executeTakeFirstOrThrow();

  if (venueSlotRulesEnabled()) {
    await trx
      .selectFrom("event_days")
      .select("id")
      .where("booking_request_id", "=", booking.id)
      .orderBy("id")
      .forUpdate()
      .execute();
    await trx
      .selectFrom("booking_quotations")
      .select("id")
      .where("id", "=", reserved.booking_quotation_id)
      .forUpdate()
      .executeTakeFirstOrThrow();
  }

  const payment = await find().forUpdate().executeTakeFirstOrThrow();

  if (!matches(payment)) return;

  if (!captured) {
    if (payment.status === "pending") {
      await trx
        .updateTable("booking_payments")
        .set({
          status: session?.status === "EXPIRED" ? "expired" : "canceled",
        })
        .where("id", "=", payment.id)
        .execute();

      await releasePaymentHoldsData(trx, payment.id, "checkout_unpaid");
    }

    return;
  }

  const reason = await reviewReason(trx, booking, payment, captured.at);

  // A closed booking no longer needs the venue, whatever was paid.
  if (reason === "booking_closed")
    await releasePaymentHoldsData(trx, payment.id, reason);

  const unavailable =
    venueSlotRulesEnabled() &&
    reason !== "booking_closed" &&
    !(await securePaymentSlots(
      trx,
      payment.organizer_id,
      booking.id,
      payment.id,
      reason === null,
    )) &&
    reason === null;

  // Money taken after a checkout closed is still recorded.
  await trx
    .updateTable("booking_payments")
    .set({
      status: "paid",
      paid_at: captured.at,
      review_reason: unavailable ? "venue_unavailable" : reason,
      xendit_payment_id: captured.paymentId,
      xendit_business_id: businessId,
      xendit_session_id:
        payment.xendit_session_id ??
        (session ? String(session.payment_session_id) : null),
    })
    .where("id", "=", payment.id)
    .execute();

  const payload = {
    bookingRequestId: booking.id,
    amountMinor: Number(payment.amount_minor),
    currency: payment.currency,
  };
  await createNotificationData(
    trx,
    { role: "admin", organizerId: payment.organizer_id },
    payment.id,
    {
      type: "payment_received",
      payload: {
        ...payload,
        organizerId: payment.organizer_id,
        ...(unavailable && { needsReview: true as const }),
      },
    },
    { inAppOnly: true },
  );

  if (booking.customer_id)
    await createNotificationData(
      trx,
      { userId: booking.customer_id, organizerId: payment.organizer_id },
      payment.id,
      { type: "payment_sent", payload },
      { inAppOnly: true },
    );
}

export async function autoConfirmPaidBooking(
  db: Kysely<DB>,
  referenceId: unknown,
) {
  if (typeof referenceId !== "string" || !uuid.test(referenceId)) return;

  const paid = await db
    .selectFrom("booking_payments")
    .select("booking_quotation_id")
    .where("id", "=", referenceId)
    .where("status", "=", "paid")
    .where("review_reason", "is", null)
    .executeTakeFirst();

  if (paid) await autoConfirmBooking(db, paid.booking_quotation_id);
}

// Xendit never answered the create request, and the customer never got the link.
// Once the expiry that request asked for has passed, its slots can be released.
async function expireLostCheckouts(db: Kysely<DB>, bookingId: string) {
  const lost = db
    .selectFrom("booking_payments")
    .select("id")
    .where("booking_request_id", "=", bookingId)
    .where("status", "=", "pending")
    .where("xendit_session_id", "is", null)
    .where("checkout_expires_at", "<=", new Date());

  if (!(await lost.executeTakeFirst())) return;

  await db.transaction().execute(async (trx) => {
    await trx
      .selectFrom("booking_requests")
      .select("id")
      .where("id", "=", bookingId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const expired = await trx
      .updateTable("booking_payments")
      .set({ status: "expired" })
      .where("id", "in", lost)
      .where("status", "=", "pending")
      .where("xendit_session_id", "is", null)
      .returning("id")
      .execute();

    for (const { id } of expired)
      await releasePaymentHoldsData(trx, id, "checkout_expired");
  });
}

// A status read can recover a captured checkout while its callback is delayed.
export async function reconcileBookingCheckouts(
  db: Kysely<DB>,
  bookingId: string,
  quotationId?: string,
) {
  if (venueSlotRulesEnabled()) await expireLostCheckouts(db, bookingId);

  const checkouts = db
    .selectFrom("booking_payments")
    .selectAll()
    .where("booking_request_id", "=", bookingId)
    .where("status", "=", "pending")
    .where("xendit_session_id", "is not", null);
  const pending = await (
    quotationId
      ? checkouts.where("booking_quotation_id", "=", quotationId)
      : checkouts
  ).execute();

  for (const row of pending) {
    try {
      const session = await getXenditSession(row.xendit_session_id!);

      if (!matchesLookupSession(session, row)) continue;

      let payment: ProviderPayment | undefined;

      if (session.status === "COMPLETED") {
        if (!session.payment_id) continue;

        payment = object(await getXenditPayment(session.payment_id));

        if (!payment) continue;
      }

      await db
        .transaction()
        .execute((trx) =>
          settleBookingPayment(trx, { source: "lookup", session, payment }),
        );
      await autoConfirmPaidBooking(db, row.id);
    } catch {
      // Keep serving the recorded payments during a provider outage.
      console.error("Could not refresh pending booking checkout");
    }
  }
}
