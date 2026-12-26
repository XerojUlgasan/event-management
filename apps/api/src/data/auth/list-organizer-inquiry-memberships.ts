import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { subscriptionExpired } from "../organizer-subscriptions/subscription-expiry.js";
import { activeOrganizerManager } from "./can-admin-access-organizer.js";

export function listOrganizerInquiryMembershipsData(
  db: Kysely<DB>,
  userId: string,
  globalRole: string,
) {
  return db
    .selectFrom("organizer_memberships as m")
    .innerJoin("organizers as o", "o.id", "m.organizer_id")
    .select(["o.id", "o.slug", "o.name"])
    .select([
      sql<"admin" | "owner" | "customer">`case
        when ${globalRole} <> 'super_admin' and ${activeOrganizerManager("m")} then m.role
        else 'customer'
      end`.as("role"),
      sql<boolean>`o.published_at is not null`.as("isPublic"),
      sql<boolean>`m.role = 'owner' and m.activated_at is not null
        and o.published_at is null and o.business_named_at is null`.as(
        "setupRequired",
      ),
      subscriptionExpired("o.id").as("subscriptionExpired"),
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
