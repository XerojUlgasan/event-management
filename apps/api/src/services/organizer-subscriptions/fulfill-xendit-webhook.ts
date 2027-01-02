import type { Kysely, Transaction } from "kysely";
import { recordXenditWebhook } from "../../data/webhooks/record-xendit-webhook.js";
import type { DB } from "../../db/types.js";
import { starterPlan } from "./plans.js";
import { getXenditPayment, getXenditSession } from "./xendit.js";
import {
  object,
  readXenditPaymentEvent,
  verifyXenditCapture,
  type ObjectValue,
  type XenditSessionLookup,
} from "./xendit-events.js";
import {
  autoConfirmPaidBooking,
  prepareBookingEvent,
  settleBookingPayment,
} from "../booking-payments/fulfill.js";
import { venueSlotRulesEnabled } from "../venue-reservations/booking-slots.js";

// Philippine civil time is UTC+08:00. Clamp the date before restoring the time.
function addMonths(date: Date, months: number) {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const last = new Date(Date.UTC(year, month + months + 1, 0)).getUTCDate();
  shifted.setUTCDate(1);
  shifted.setUTCMonth(month + months);
  shifted.setUTCDate(Math.min(day, last));

  return new Date(shifted.getTime() - 8 * 60 * 60 * 1000);
}

async function applyPaymentUpdate(
  db: Transaction<DB>,
  event: unknown,
  businessId: unknown,
  value: ObjectValue | undefined,
  lookup?: XenditSessionLookup,
) {
  const update = readXenditPaymentEvent(event, businessId, value);

  if (!update) return;

  const { data, referenceId, sessionEvent } = update;

  // Lock subscription first, in the same order as checkout.
  const subscription = await db
    .selectFrom("organizer_subscriptions as subscription")
    .innerJoin(
      "organizer_subscription_payments as payment",
      "payment.subscription_id",
      "subscription.id",
    )
    .select([
      "subscription.id",
      "subscription.organizer_id",
      "subscription.plan_code",
    ])
    .where("payment.id", "=", referenceId)
    .forUpdate("subscription")
    .executeTakeFirst();

  if (!subscription) return;

  const payment = await db
    .selectFrom("organizer_subscription_payments")
    .selectAll()
    .where("id", "=", referenceId)
    .executeTakeFirst();

  if (
    !payment ||
    payment.status === "paid" ||
    payment.plan_code !== starterPlan.code ||
    payment.currency !== starterPlan.currency ||
    (payment.xendit_business_id && payment.xendit_business_id !== businessId) ||
    (sessionEvent &&
      payment.xendit_session_id &&
      payment.xendit_session_id !== data.payment_session_id)
  )
    return;

  if (
    sessionEvent &&
    (data.currency !== payment.currency ||
      data.amount !== payment.amount_centavos / 100)
  )
    return;

  if (
    event === "payment_session.expired" ||
    event === "payment_session.canceled"
  ) {
    if (payment.status !== "pending") return;

    if (!payment.xendit_session_id) {
      const session = await getXenditSession(data.payment_session_id as string);

      if (
        session.payment_session_id !== data.payment_session_id ||
        session.reference_id !== payment.id ||
        session.business_id !== businessId ||
        session.status !== data.status ||
        session.amount !== data.amount ||
        session.currency !== data.currency
      )
        return;
    }

    await db
      .updateTable("organizer_subscription_payments")
      .set({
        status: event === "payment_session.expired" ? "expired" : "canceled",
      })
      .where("id", "=", payment.id)
      .execute();

    return;
  }

  const captured = await verifyXenditCapture(
    update,
    {
      referenceId: payment.id,
      amount: payment.amount_centavos / 100,
      currency: payment.currency,
      paymentId: payment.xendit_payment_id,
    },
    lookup,
  );

  if (!captured) return;

  await db
    .updateTable("organizer_subscription_payments")
    .set({
      status: "paid",
      paid_at: captured.at,
      xendit_payment_id: captured.paymentId,
      xendit_business_id: update.businessId,
      xendit_session_id:
        payment.xendit_session_id ??
        (sessionEvent ? String(data.payment_session_id) : null),
    })
    .where("id", "=", payment.id)
    .execute();
  const paid = await db
    .selectFrom("organizer_subscription_payments")
    .select(["paid_at", "plan_code"])
    .where("subscription_id", "=", payment.subscription_id)
    .where("status", "=", "paid")
    .orderBy("paid_at")
    .orderBy("id")
    .execute();
  let expiry: Date | null = null;

  for (const row of paid) {
    if (row.plan_code !== starterPlan.code || !row.paid_at)
      throw new Error("Unsupported paid subscription plan");

    const start: Date = expiry && expiry > row.paid_at ? expiry : row.paid_at;
    expiry = addMonths(start, starterPlan.termMonths);
  }

  await db
    .updateTable("organizer_subscriptions")
    .set({ plan_code: payment.plan_code, expires_at: expiry })
    .where("id", "=", subscription.id)
    .execute();

  // Activate the pending owner in the same transaction as the first capture.
  if (!subscription.plan_code)
    await db
      .updateTable("organizer_memberships")
      .set({ activated_at: captured.at })
      .where("organizer_id", "=", subscription.organizer_id)
      .where("role", "=", "owner")
      .where("activated_at", "is", null)
      .where(
        "user_id",
        "in",
        db
          .selectFrom("users")
          .select("id")
          .where("role", "in", ["customer", "admin"]),
      )
      .execute();
}

// A status read can recover a captured checkout while its callback is delayed.
export async function reconcilePendingCheckout(
  db: Kysely<DB>,
  organizerId: string,
) {
  const pending = await db
    .selectFrom("organizer_subscription_payments as payment")
    .innerJoin(
      "organizer_subscriptions as subscription",
      "subscription.id",
      "payment.subscription_id",
    )
    .select([
      "payment.id",
      "payment.xendit_session_id",
      "payment.xendit_business_id",
      "payment.amount_centavos",
      "payment.currency",
    ])
    .where("subscription.organizer_id", "=", organizerId)
    .where("payment.status", "=", "pending")
    .executeTakeFirst();

  if (!pending?.xendit_session_id) return;

  let session: Awaited<ReturnType<typeof getXenditSession>>;
  let payment: ObjectValue | undefined;
  let processingPaymentId: string | undefined;

  try {
    session = await getXenditSession(pending.xendit_session_id);

    if (
      session.status === "ACTIVE" ||
      session.reference_id !== pending.id ||
      session.payment_session_id !== pending.xendit_session_id ||
      session.business_id !== pending.xendit_business_id ||
      session.amount !== pending.amount_centavos / 100 ||
      session.currency !== pending.currency
    )
      return;

    if (session.status === "COMPLETED") {
      processingPaymentId = pending.id;

      if (!session.payment_id) return processingPaymentId;

      payment = object(await getXenditPayment(session.payment_id));

      if (!payment) return processingPaymentId;
    }
  } catch {
    // Keep serving the last recorded entitlement during a provider outage.
    console.error("Could not refresh pending organizer checkout");

    return processingPaymentId;
  }

  const event = {
    COMPLETED: "payment_session.completed",
    EXPIRED: "payment_session.expired",
    CANCELED: "payment_session.canceled",
  }[session.status];

  await db
    .transaction()
    .execute((trx) =>
      applyPaymentUpdate(
        trx,
        event,
        session.business_id,
        session,
        payment && { session, payment },
      ),
    );

  return processingPaymentId;
}

export async function processXenditWebhook(
  db: Kysely<DB>,
  payload: ObjectValue,
  rawBody: string,
) {
  const { id } = await recordXenditWebhook(db, payload, rawBody);
  const paymentEvent = readXenditPaymentEvent(
    payload.event,
    payload.business_id,
    object(payload.data),
  );
  const alreadyProcessed =
    venueSlotRulesEnabled() && paymentEvent
      ? await db
          .selectFrom("xendit_webhook_events")
          .select("processed_at")
          .where("id", "=", id)
          .executeTakeFirstOrThrow()
      : null;
  const prepared =
    venueSlotRulesEnabled() && paymentEvent && !alreadyProcessed?.processed_at
      ? await prepareBookingEvent(db, paymentEvent)
      : undefined;

  await db.transaction().execute(async (trx) => {
    const event = await trx
      .selectFrom("xendit_webhook_events")
      .select("processed_at")
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirstOrThrow();

    if (event.processed_at) return;

    await applyPaymentUpdate(
      trx,
      payload.event,
      payload.business_id,
      object(payload.data),
    );

    // Booking payments are separate records; each handler ignores the other's.
    if (paymentEvent)
      await settleBookingPayment(
        trx,
        {
          source: "webhook",
          event: paymentEvent,
        },
        prepared,
      );

    await trx
      .updateTable("xendit_webhook_events")
      .set({ processed_at: new Date() })
      .where("id", "=", id)
      .execute();
  });
  // Also on a replay, so a provider retry can finish an interrupted confirmation.
  await autoConfirmPaidBooking(db, object(payload.data)?.reference_id);
}
