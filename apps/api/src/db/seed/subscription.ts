import { starterPlan } from "../../services/organizer-subscriptions/plans.js";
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
// An existing subscription is left as it is.
export async function seedSubscription(db: SeedDb, organizerId: string) {
  const paidAt = new Date();

  const subscription = await db
    .insertInto("organizer_subscriptions")
    .values({
      organizer_id: organizerId,
      plan_code: starterPlan.code,
      expires_at: addOneMonth(paidAt),
    })
    .onConflict((conflict) => conflict.column("organizer_id").doNothing())
    .returning("id")
    .executeTakeFirst();

  if (!subscription) return;

  await db
    .insertInto("organizer_subscription_payments")
    .values({
      id: scenarioId(`rollout:subscription-payment:${organizerId}`),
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
