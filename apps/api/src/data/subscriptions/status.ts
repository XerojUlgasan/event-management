import { sql, type RawBuilder } from "kysely";
import type { SubscriptionStatus } from "@event-management/contracts/subscription-status";

export function subscriptionStatus(
  expiresAt: RawBuilder<unknown>,
  now: RawBuilder<unknown> = sql`now()`,
): RawBuilder<SubscriptionStatus> {
  return sql<SubscriptionStatus>`case
    when ${expiresAt} is null then 'none'
    when ${now} < ${expiresAt} then 'active'
    when ${now} < ${expiresAt} + interval '168 hours' then 'grace'
    else 'expired'
  end`;
}
