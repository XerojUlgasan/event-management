import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export async function listStarterPaymentsData(
  db: Kysely<DB>,
  organizerId: string,
) {
  return db
    .selectFrom("organizer_subscription_payments as payment")
    .innerJoin(
      "organizer_subscriptions as subscription",
      "subscription.id",
      "payment.subscription_id",
    )
    .select([
      "payment.created_at as createdAt",
      "payment.amount_centavos as amountMinor",
      "payment.currency",
      "payment.status",
    ])
    .where("subscription.organizer_id", "=", organizerId)
    .where("payment.plan_code", "=", "starter")
    .orderBy("payment.created_at", "desc")
    .orderBy("payment.id", "desc")
    .limit(20)
    .execute();
}
