import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { payMongoRequest } from "../billing/paymongo.js";
import { reconcileOrganizerSubscription } from "./reconcile.js";

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};

const str = (v: unknown): string | null =>
  typeof v === "string" && v.length ? v : null;

const supported = new Set([
  "subscription.invoice.paid",
  "subscription.invoice.payment_failed",
  "payment.paid",
  "subscription.updated",
  "subscription.past_due",
  "subscription.unpaid",
]);

function markProcessed(db: Kysely<DB>, eventId: string) {
  return db
    .updateTable("paymongo_webhook_events")
    .set({ processed_at: new Date() })
    .where("id", "=", eventId)
    .where("processed_at", "is", null)
    .execute();
}

async function attachVerifiedPayment(
  db: Kysely<DB>,
  eventId: string,
  paymentId: string,
  details: Obj,
) {
  if (!paymentId.startsWith("pay_")) throw new Error("Invalid payment event");

  const payment = obj(
    obj(await payMongoRequest(`/payments/${encodeURIComponent(paymentId)}`))
      .data,
  );
  const a = obj(payment.attributes);
  const amount = a.amount;
  const currency = str(a.currency);
  const intentId = str(a.payment_intent_id);
  const eventIntent =
    str(details.payment_intent_id) ?? str(obj(details.payment_intent).id);

  if (
    payment.id !== paymentId ||
    a.livemode !== false ||
    a.status !== "paid" ||
    typeof amount !== "number" ||
    !Number.isInteger(amount) ||
    !currency ||
    (details.livemode !== undefined && details.livemode !== false) ||
    (details.amount !== undefined && details.amount !== amount) ||
    (details.currency !== undefined && details.currency !== currency) ||
    (eventIntent && eventIntent !== intentId)
  ) {
    throw new Error("Payment does not match the provider record");
  }

  if (!intentId) {
    await markProcessed(db, eventId);

    return;
  }

  const invoice = db
    .selectFrom("organizer_payments")
    .selectAll()
    .where("livemode", "=", false)
    .where("paymongo_payment_intent_id", "=", intentId);

  if (!(await invoice.executeTakeFirst())) {
    const list = obj(
      await payMongoRequest(
        `/subscriptions/invoices?${new URLSearchParams({ payment_intent_id: intentId, limit: "2" })}`,
      ),
    );

    if (
      Array.isArray(list.data) &&
      list.data.length === 0 &&
      list.has_more !== true
    ) {
      // This merchant payment belongs to a one-time payment intent.
      await markProcessed(db, eventId);

      return;
    }

    throw new Error("Payment invoice is not yet verified");
  }

  await db.transaction().execute(async (trx) => {
    const matches = await trx
      .selectFrom("organizer_payments")
      .selectAll()
      .where("livemode", "=", false)
      .where("paymongo_payment_intent_id", "=", intentId)
      .limit(2)
      .forUpdate()
      .execute();
    const [saved] = matches;

    if (
      matches.length !== 1 ||
      !saved ||
      saved.status !== "paid" ||
      saved.amount_centavos !== amount ||
      saved.currency !== currency ||
      (saved.paymongo_payment_id && saved.paymongo_payment_id !== paymentId)
    ) {
      throw new Error("Payment does not match a verified paid invoice");
    }

    const paidAt =
      typeof a.paid_at === "number" &&
      Number.isFinite(a.paid_at) &&
      a.paid_at > 0
        ? new Date(a.paid_at * 1_000)
        : null;
    await trx
      .updateTable("organizer_payments")
      .set({
        paymongo_payment_id: paymentId,
        paid_at: saved.paid_at ?? paidAt,
        updated_at: new Date(),
      })
      .where("id", "=", saved.id)
      .execute();
    await markProcessed(trx, eventId);
  });
}

export async function receivePaymongoEvent(
  db: Kysely<DB>,
  payload: unknown,
): Promise<void> {
  const root = obj(payload),
    event = obj(root.data),
    attrs = obj(event.attributes),
    resource = obj(attrs.data),
    details = obj(resource.attributes);
  const eventId = str(event.id),
    type = str(attrs.type),
    resourceId = str(resource.id);

  if (
    !eventId?.startsWith("evt_") ||
    !type ||
    !resourceId ||
    attrs.livemode !== false ||
    typeof attrs.created_at !== "number" ||
    !Number.isFinite(attrs.created_at)
  ) {
    throw new Error("Invalid webhook payload");
  }

  const saved = await db
    .insertInto("paymongo_webhook_events")
    .values({
      paymongo_event_id: eventId,
      dedupe_key: eventId,
      event_type: type,
      livemode: false,
      resource_id: resourceId,
      payload: sql`${JSON.stringify(payload)}::jsonb`,
      occurred_at: new Date(attrs.created_at * 1000),
    })
    .onConflict((conflict) =>
      conflict
        .columns(["livemode", "dedupe_key"])
        .doUpdateSet({ dedupe_key: eventId }),
    )
    .returning(["id", "processed_at", "event_type", "resource_id"])
    .executeTakeFirstOrThrow();

  if (saved.event_type !== type || saved.resource_id !== resourceId)
    throw new Error("Webhook event identity conflict");

  if (saved.processed_at) return;

  if (!supported.has(type)) {
    await markProcessed(db, saved.id);

    return;
  }

  if (type === "payment.paid")
    return attachVerifiedPayment(db, saved.id, resourceId, details);

  let subscriptionId: string | null = resourceId;
  let invoiceId: string | undefined;

  if (type.startsWith("subscription.invoice.")) {
    if (!resourceId.startsWith("inv_"))
      throw new Error("Invalid invoice event");

    invoiceId = resourceId;
    const fetched = obj(
      obj(
        await payMongoRequest(
          `/subscriptions/invoices/${encodeURIComponent(resourceId)}`,
        ),
      ).data,
    );
    const a = obj(fetched.attributes);

    if (fetched.id !== resourceId || a.livemode !== false)
      throw new Error("Invalid provider invoice");

    subscriptionId = str(obj(a.subscription).id) ?? str(a.resource_id);

    if (details.resource_id && details.resource_id !== subscriptionId)
      throw new Error("Event and provider invoice subscriptions do not match");
  }

  if (!subscriptionId?.startsWith("subs_"))
    throw new Error("Event subscription is unknown");

  const local = await db
    .selectFrom("organizer_subscriptions")
    .select("id")
    .where("livemode", "=", false)
    .where("paymongo_subscription_id", "=", subscriptionId)
    .executeTakeFirst();

  if (!local) throw new Error("Event subscription is not yet linked");

  await reconcileOrganizerSubscription(db, local.id, {
    id: saved.id,
    invoiceId,
    requirePaid: type === "subscription.invoice.paid",
  });
}
