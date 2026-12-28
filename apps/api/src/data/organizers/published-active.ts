import { sql, type RawBuilder } from "kysely";
import { subscriptionStatus } from "../subscriptions/status.js";

/** Public visibility, evaluated against database time. */
export function publishedActive(alias: string): RawBuilder<boolean> {
  const id = sql.ref(`${alias}.id`);
  const published = sql.ref(`${alias}.published_at`);

  return sql<boolean>`${published} is not null and exists (
    select 1 from organizer_subscriptions as public_subscription
    where public_subscription.organizer_id = ${id}
      and ${subscriptionStatus(sql`public_subscription.expires_at`)} = 'active'
  )`;
}

/**
 * Subscription check for new business, independent of publication.
 * Uses the clock at this statement: now() would predate any lock wait.
 */
export function activeSubscription(
  organizerId: RawBuilder<unknown>,
): RawBuilder<boolean> {
  return sql<boolean>`exists (
    select 1 from organizer_subscriptions as active_subscription
    where active_subscription.organizer_id = ${organizerId}
      and ${subscriptionStatus(sql`active_subscription.expires_at`, sql`clock_timestamp()`)} = 'active'
  )`;
}
