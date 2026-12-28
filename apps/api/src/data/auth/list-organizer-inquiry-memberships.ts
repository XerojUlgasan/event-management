import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { subscriptionStatus } from "../subscriptions/status.js";
import { activeOrganizerManager } from "./can-admin-access-organizer.js";

export function listOrganizerInquiryMembershipsData(
  db: Kysely<DB>,
  userId: string,
  globalRole: string,
) {
  return db
    .selectFrom("organizer_memberships as m")
    .innerJoin("organizers as o", "o.id", "m.organizer_id")
    .leftJoin(
      "organizer_subscriptions as subscription",
      "subscription.organizer_id",
      "o.id",
    )
    .select(["o.id", "o.slug", "o.name"])
    .select([
      sql<"admin" | "owner" | "customer">`case
        when ${globalRole} <> 'super_admin' and ${activeOrganizerManager("m")} then m.role
        else 'customer'
      end`.as("role"),
      subscriptionStatus(sql`subscription.expires_at`).as("status"),
      sql<Date | null>`subscription.expires_at`.as("expiresAt"),
      sql<Date | null>`subscription.expires_at + interval '168 hours'`.as(
        "graceEndsAt",
      ),
      sql<boolean>`o.published_at is not null`.as("isPublic"),
      sql<boolean>`m.role = 'owner' and m.activated_at is not null
        and o.published_at is null and o.business_named_at is null`.as(
        "setupRequired",
      ),
    ])
    .where("m.user_id", "=", userId)
    .where((eb) =>
      eb.or([
        eb("m.role", "!=", "owner"),
        eb("m.activated_at", "is not", null),
      ]),
    )
    .orderBy("m.created_at")
    .orderBy("o.id");
}
