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
  verifyXenditPaymentRecord,
  type ObjectValue,
  type ParsedPaymentEvent,
} from "../organizer-subscriptions/xendit-events.js";
import { quotationDeadline } from "./deadline.js";
import { quotationMoney } from "./summary.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type XenditSession = Awaited<ReturnType<typeof getXenditSession>>;

type ProviderPayment = ObjectValue;

type Evidence =
  | { source: "webhook"; event: ParsedPaymentEvent }
  | { source: "lookup"; session: XenditSession; payment?: ProviderPayment };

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
    return verifyXenditCapture(evidence.event, { ...expected, paymentId: null });

  const { session, payment } = evidence;

  if (
    !session.payment_id ||
    !payment ||
    (session.payment_request_id &&
      session.payment_request_id !== payment.payment_request_id)
  )
    return null;

  return verifyXenditPaymentRecord(payment, {
    ...expected,
    businessId: session.business_id,
    paymentId: session.payment_id,
  });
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
  if (session && closing && !reserved.xendit_session_id) {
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
    : await verifyBookingCapture(evidence, reserved);

  if (!closing && !captured) return;

  // Booking first, the same order as sending, answering and confirming.
  const booking = await trx
    .selectFrom("booking_requests")
    .select(["id", "status", "customer_id"])
    .where("id", "=", reserved.booking_request_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const payment = await find().forUpdate().executeTakeFirstOrThrow();

  if (!matches(payment)) return;

  if (!captured) {
    if (payment.status === "pending")
      await trx
        .updateTable("booking_payments")
        .set({
          status: session?.status === "EXPIRED" ? "expired" : "canceled",
        })
        .where("id", "=", payment.id)
        .execute();

    return;
  }

  // Money taken after a checkout closed is still recorded.
  await trx
    .updateTable("booking_payments")
    .set({
      status: "paid",
      paid_at: captured.at,
      review_reason: await reviewReason(trx, booking, payment, captured.at),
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
      payload: { ...payload, organizerId: payment.organizer_id },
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

// A status read can recover a captured checkout while its callback is delayed.
export async function reconcileBookingCheckouts(
  db: Kysely<DB>,
  bookingId: string,
  quotationId?: string,
) {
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
