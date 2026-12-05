import type { Kysely, Transaction } from "kysely";
import { recordXenditWebhook } from "../../data/webhooks/record-xendit-webhook.js";
import type { DB } from "../../db/types.js";
import { getXenditPayment, getXenditSession } from "./xendit.js";

type ObjectValue = Record<string, unknown>;

const object = (value: unknown): ObjectValue | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as ObjectValue)
    : undefined;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function capture(value: ObjectValue) {
  if (!Array.isArray(value.captures) || value.captures.length !== 1)
    return null;

  const item = object(value.captures[0]);

  if (
    !item ||
    typeof item.capture_timestamp !== "string" ||
    !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(item.capture_timestamp)
  )
    return null;

  const at = new Date(item.capture_timestamp);

  if (Number.isNaN(at.getTime())) return null;

  return { at, amount: item.capture_amount, id: item.capture_id };
}

// Philippine civil time is UTC+08:00. Clamp the date before restoring the time.
function addMonth(date: Date) {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const last = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  shifted.setUTCDate(1);
  shifted.setUTCMonth(month + 1);
  shifted.setUTCDate(Math.min(day, last));

  return new Date(shifted.getTime() - 8 * 60 * 60 * 1000);
}

async function applyPaymentUpdate(
  db: Transaction<DB>,
  event: unknown,
  businessId: unknown,
  data: ObjectValue | undefined,
  verifiedPayment?: ObjectValue,
) {
  if (
    event !== "payment.capture" &&
    event !== "payment_session.completed" &&
    event !== "payment_session.expired" &&
    event !== "payment_session.canceled"
  )
    return;

  if (
    !data ||
    typeof data.reference_id !== "string" ||
    !uuid.test(data.reference_id)
  )
    return;

  const sessionEvent = event !== "payment.capture";

  if (
    typeof businessId !== "string" ||
    !businessId ||
    (data.business_id !== undefined && data.business_id !== businessId)
  )
    return;

  if (
    sessionEvent &&
    (data.session_type !== "PAY" ||
      data.mode !== "PAYMENT_LINK" ||
      typeof data.payment_session_id !== "string" ||
      !data.payment_session_id ||
      data.status !==
        (event === "payment_session.completed"
          ? "COMPLETED"
          : event === "payment_session.expired"
            ? "EXPIRED"
            : "CANCELED"))
  )
    return;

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
    .where("payment.id", "=", data.reference_id)
    .forUpdate("subscription")
    .executeTakeFirst();

  if (!subscription) return;

  const payment = await db
    .selectFrom("organizer_subscription_payments")
    .selectAll()
    .where("id", "=", data.reference_id)
    .executeTakeFirst();

  if (
    !payment ||
    payment.status === "paid" ||
    payment.plan_code !== "starter" ||
    payment.currency !== "PHP" ||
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

  if (
    typeof data.payment_id !== "string" ||
    !data.payment_id ||
    (payment.xendit_payment_id && payment.xendit_payment_id !== data.payment_id)
  )
    return;

  const verified =
    verifiedPayment ?? object(await getXenditPayment(data.payment_id));

  if (!verified) return;

  const captured = capture(verified);

  if (
    !captured ||
    captured.amount !== payment.amount_centavos / 100 ||
    typeof captured.id !== "string" ||
    !captured.id ||
    verified.payment_id !== data.payment_id ||
    verified.reference_id !== payment.id ||
    verified.business_id !== businessId ||
    verified.type !== "PAY" ||
    verified.status !== "SUCCEEDED" ||
    verified.capture_method !== "AUTOMATIC" ||
    verified.currency !== payment.currency ||
    verified.request_amount !== payment.amount_centavos / 100
  )
    return;

  if (event === "payment.capture") {
    const callbackCapture = capture(data);

    if (
      !callbackCapture ||
      callbackCapture.id !== captured.id ||
      callbackCapture.at.getTime() !== captured.at.getTime() ||
      callbackCapture.amount !== captured.amount ||
      data.type !== verified.type ||
      data.status !== verified.status ||
      data.capture_method !== verified.capture_method ||
      data.currency !== verified.currency ||
      data.request_amount !== verified.request_amount ||
      data.payment_request_id !== verified.payment_request_id
    )
      return;
  } else if (
    data.payment_request_id &&
    data.payment_request_id !== verified.payment_request_id
  )
    return;

  await db
    .updateTable("organizer_subscription_payments")
    .set({
      status: "paid",
      paid_at: captured.at,
      xendit_payment_id: data.payment_id,
      xendit_business_id: businessId,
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
    if (row.plan_code !== "starter" || !row.paid_at)
      throw new Error("Unsupported paid subscription plan");

    const start: Date = expiry && expiry > row.paid_at ? expiry : row.paid_at;
    expiry = addMonth(start);
  }

  await db
    .updateTable("organizer_subscriptions")
    .set({ plan_code: "starter", expires_at: expiry })
    .where("id", "=", subscription.id)
    .execute();

  // The first verified payment grants the purchasing account its workspace.
  // The payment, subscription and membership commit together on either path.
  if (!subscription.plan_code) {
    const owner = await db
      .selectFrom("organizer_onboardings as onboarding")
      .innerJoin("users as owner", "owner.id", "onboarding.user_id")
      .select("onboarding.user_id")
      .where("onboarding.organizer_id", "=", subscription.organizer_id)
      .where("owner.role", "in", ["customer", "admin"])
      .executeTakeFirst();

    if (owner)
      await db
        .insertInto("organizer_memberships")
        .values({
          organizer_id: subscription.organizer_id,
          user_id: owner.user_id,
          role: "admin",
        })
        .onConflict((conflict) =>
          conflict
            .columns(["organizer_id", "user_id"])
            .doUpdateSet({ role: "admin" }),
        )
        .execute();
  }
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
    .select(["payment.id", "payment.xendit_session_id"])
    .where("subscription.organizer_id", "=", organizerId)
    .where("payment.status", "=", "pending")
    .executeTakeFirst();

  if (!pending) return;

  if (!pending.xendit_session_id) {
    await db
      .updateTable("organizer_subscription_payments")
      .set({ status: "expired" })
      .where("id", "=", pending.id)
      .where("status", "=", "pending")
      .where("xendit_session_id", "is", null)
      .where("checkout_expires_at", "<=", new Date())
      .execute();

    return;
  }

  let session: Awaited<ReturnType<typeof getXenditSession>>;
  let payment: ObjectValue | undefined;

  try {
    session = await getXenditSession(pending.xendit_session_id);

    if (
      session.status === "ACTIVE" ||
      session.reference_id !== pending.id ||
      session.payment_session_id !== pending.xendit_session_id
    )
      return;

    if (session.status === "COMPLETED") {
      if (!session.payment_id) return;

      payment = object(await getXenditPayment(session.payment_id));

      if (!payment) return;
    }
  } catch {
    // Keep serving the last recorded entitlement during a provider outage.
    console.error("Could not refresh pending organizer checkout");

    return;
  }

  const event = {
    COMPLETED: "payment_session.completed",
    EXPIRED: "payment_session.expired",
    CANCELED: "payment_session.canceled",
  }[session.status];

  await db
    .transaction()
    .execute((trx) =>
      applyPaymentUpdate(trx, event, session.business_id, session, payment),
    );
}

export async function processXenditWebhook(
  db: Kysely<DB>,
  payload: ObjectValue,
  rawBody: string,
) {
  const { id } = await recordXenditWebhook(db, payload, rawBody);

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
    await trx
      .updateTable("xendit_webhook_events")
      .set({ processed_at: new Date() })
      .where("id", "=", id)
      .execute();
  });
}
