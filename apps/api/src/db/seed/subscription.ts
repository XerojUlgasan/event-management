import { starterPlan } from "../../services/organizer-subscriptions/plans.js";
import { seedCalendar } from "./calendar.js";
import { scenarioId, type SeedDb } from "./context.js";

// Matches fulfilment: one calendar month in Philippine time (UTC+08:00),
// with the date clamped to the end of a shorter month.
function addOneMonth(date: Date) {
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

// Renewal recalculates expiry from paid payments, so the date needs one.
// Only shift the original demo subscription when it has no later renewals.
export async function seedSubscription(
  db: SeedDb,
  organizerId: string,
  paidAt: Date,
) {
  const subscription = await db
    .insertInto("organizer_subscriptions")
    .values({
      organizer_id: organizerId,
      plan_code: starterPlan.code,
      expires_at: addOneMonth(paidAt),
      created_at: new Date(paidAt.getTime() - 7 * 86400000),
    })
    .onConflict((conflict) => conflict.column("organizer_id").doNothing())
    .returning("id")
    .executeTakeFirst();

  // A subscription without the seed receipt belongs to the application.
  const paymentId = scenarioId(`rollout:subscription-payment:${organizerId}`);
  const existing =
    subscription ??
    (await db
      .selectFrom("organizer_subscription_payments as p")
      .innerJoin("organizer_subscriptions as s", "s.id", "p.subscription_id")
      .select(["s.id", "p.paid_at"])
      .where("s.organizer_id", "=", organizerId)
      .where("p.id", "=", paymentId)
      .executeTakeFirst());

  if (!existing) return;

  let anchor =
    "paid_at" in existing && existing.paid_at instanceof Date
      ? existing.paid_at
      : paidAt;

  if (
    !subscription &&
    seedCalendar(anchor).today !== seedCalendar(paidAt).today
  ) {
    const current = await db
      .selectFrom("organizer_subscriptions")
      .select("expires_at")
      .where("id", "=", existing.id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const renewal = await db
      .selectFrom("organizer_subscription_payments")
      .select("id")
      .where("subscription_id", "=", existing.id)
      .where("status", "=", "paid")
      .where("id", "!=", paymentId)
      .executeTakeFirst();

    if (
      !renewal &&
      current.expires_at?.getTime() === addOneMonth(anchor).getTime()
    ) {
      anchor = paidAt;
      await db
        .updateTable("organizer_subscriptions")
        .set({
          expires_at: addOneMonth(anchor),
          created_at: new Date(anchor.getTime() - 7 * 86400000),
        })
        .where("id", "=", existing.id)
        .execute();
      await db
        .updateTable("organizer_subscription_payments")
        .set({
          created_at: anchor,
          paid_at: anchor,
          checkout_expires_at: anchor,
        })
        .where("subscription_id", "=", existing.id)
        .where("id", "=", paymentId)
        .execute();
    }
  }

  for (const [i, status] of (
    ["expired", "canceled", "expired"] as const
  ).entries()) {
    const started = new Date(anchor.getTime() - (6 - i * 2) * 86400000);
    await db
      .insertInto("organizer_subscription_payments")
      .values({
        id: scenarioId(`rollout:subscription-attempt:${organizerId}:${i}`),
        subscription_id: existing.id,
        plan_code: starterPlan.code,
        amount_centavos: starterPlan.amountMinor,
        currency: starterPlan.currency,
        status,
        created_at: started,
        checkout_expires_at: new Date(started.getTime() + 3600000),
      })
      .onConflict((c) =>
        c
          .column("id")
          .doUpdateSet({
            created_at: started,
            checkout_expires_at: new Date(started.getTime() + 3600000),
          })
          .where(
            "organizer_subscription_payments.subscription_id",
            "=",
            existing.id,
          )
          .where("organizer_subscription_payments.status", "=", status)
          .where("organizer_subscription_payments.created_at", "!=", started),
      )
      .execute();
  }

  if (!subscription) return;

  await db
    .insertInto("organizer_subscription_payments")
    .values({
      id: paymentId,
      created_at: paidAt,
      subscription_id: subscription.id,
      plan_code: starterPlan.code,
      amount_centavos: starterPlan.amountMinor,
      currency: starterPlan.currency,
      status: "paid",
      checkout_expires_at: paidAt,
      paid_at: paidAt,
    })
    .execute();
}
