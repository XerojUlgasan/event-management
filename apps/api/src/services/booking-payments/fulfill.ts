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
  readXenditPaymentEvent,
  verifyXenditCapture,
  type ObjectValue,
} from "../organizer-subscriptions/xendit-events.js";
import { quotationDeadline } from "./deadline.js";
import { quotationMoney } from "./summary.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

export async function applyBookingPaymentUpdate(
  trx: Transaction<DB>,
  event: unknown,
  businessId: unknown,
  value: ObjectValue | undefined,
  verifiedPayment?: ObjectValue,
) {
  const update = readXenditPaymentEvent(event, businessId, value);

  if (!update) return;

  const { data, sessionEvent } = update;

  const find = () =>
    trx
      .selectFrom("booking_payments")
      .selectAll()
      .where("id", "=", update.referenceId);

  const reserved = await find().executeTakeFirst();

  // Subscription references belong to the other handler.
  if (!reserved) return;

  const matches = (payment: Selectable<BookingPayments>) =>
    payment.status !== "paid" &&
    (!payment.xendit_business_id ||
      payment.xendit_business_id === update.businessId) &&
    (!sessionEvent ||
      ((!payment.xendit_session_id ||
        payment.xendit_session_id === data.payment_session_id) &&
        data.currency === payment.currency &&
        data.amount === Number(payment.amount_minor) / 100));

  if (!matches(reserved)) return;

  const closing =
    update.event === "payment_session.expired" ||
    update.event === "payment_session.canceled";

  // Ask the provider before taking the booking lock.
  if (closing && !reserved.xendit_session_id) {
    const session = await getXenditSession(data.payment_session_id as string);

    if (
      session.payment_session_id !== data.payment_session_id ||
      session.reference_id !== reserved.id ||
      session.business_id !== update.businessId ||
      session.status !== data.status ||
      session.amount !== data.amount ||
      session.currency !== data.currency
    )
      return;
  }

  const captured = closing
    ? null
    : await verifyXenditCapture(
        update,
        {
          referenceId: reserved.id,
          amount: Number(reserved.amount_minor) / 100,
          currency: reserved.currency,
          paymentId: null,
        },
        verifiedPayment,
      );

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
          status:
            update.event === "payment_session.expired" ? "expired" : "canceled",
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
      xendit_business_id: update.businessId,
      xendit_session_id:
        payment.xendit_session_id ??
        (sessionEvent ? String(data.payment_session_id) : null),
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

      if (
        session.status === "ACTIVE" ||
        session.reference_id !== row.id ||
        session.payment_session_id !== row.xendit_session_id ||
        session.business_id !== row.xendit_business_id ||
        session.amount !== Number(row.amount_minor) / 100 ||
        session.currency !== row.currency
      )
        continue;

      let payment: ObjectValue | undefined;

      if (session.status === "COMPLETED") {
        if (!session.payment_id) continue;

        payment = object(await getXenditPayment(session.payment_id));

        if (!payment) continue;
      }

      const event = {
        COMPLETED: "payment_session.completed",
        EXPIRED: "payment_session.expired",
        CANCELED: "payment_session.canceled",
      }[session.status];

      await db
        .transaction()
        .execute((trx) =>
          applyBookingPaymentUpdate(
            trx,
            event,
            session.business_id,
            session,
            payment,
          ),
        );
      await autoConfirmPaidBooking(db, row.id);
    } catch {
      // Keep serving the recorded payments during a provider outage.
      console.error("Could not refresh pending booking checkout");
    }
  }
}
