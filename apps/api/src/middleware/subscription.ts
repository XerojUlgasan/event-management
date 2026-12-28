import {
  can,
  subscriptionInactiveError,
  type SubscriptionAction,
} from "@event-management/contracts/subscription-status";
import { sql, type Kysely } from "kysely";
import type { DB } from "../db/types.js";
import { subscriptionStatus } from "../data/subscriptions/status.js";

export const inactiveSubscription = {
  error: "Your organizer subscription does not allow this action.",
  code: subscriptionInactiveError,
};

export function requiredSubscriptionAction(
  method: string,
  requestPath: string,
): SubscriptionAction | null {
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return null;
  const path = requestPath.replace(/^\/v1(?=\/)/, "");
  if (method === "POST") {
    if (/^\/admin\/conversations\/[^/]+\/read\/?$/.test(path)) return null;
    if (
      /^\/(?:organizer-operations|admin)\/conversations\/[^/]+\/messages\/?$/.test(
        path,
      ) ||
      /^\/organizer-workspaces\/[^/]+\/conversations\/[^/]+\/messages\/?$/.test(
        path,
      )
    )
      return "message";
    if (/^\/organizer-operations\/subscription\/checkout\/?$/.test(path))
      return "renew";
  }
  return "manage";
}

export async function organizerAllows(
  db: Kysely<DB>,
  organizerId: string,
  action: SubscriptionAction,
) {
  const row = await db
    .selectFrom("organizers as o")
    .leftJoin("organizer_subscriptions as s", "s.organizer_id", "o.id")
    .select(subscriptionStatus(sql`s.expires_at`).as("status"))
    .where("o.id", "=", organizerId)
    .executeTakeFirst();
  return row !== undefined && can(row.status, action);
}
