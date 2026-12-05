import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { activeOrganizerManager } from "./can-admin-access-organizer.js";

export function listAdminOrganizerMembershipsData(
  db: Kysely<DB>,
  userId: string,
  slug?: string,
) {
  const memberships = db
    .selectFrom("organizer_memberships as m")
    .innerJoin("organizers as o", "o.id", "m.organizer_id")
    .select([
      "o.id",
      "o.slug",
      "o.name",
      "m.role",
      sql<boolean>`o.published_at is not null`.as("isPublic"),
      sql<boolean>`m.role = 'owner' and o.published_at is null and o.business_named_at is null`.as(
        "setupRequired",
      ),
    ])
    .where("m.user_id", "=", userId)
    .where(activeOrganizerManager("m"))
    .$narrowType<{ role: "admin" | "owner" }>()
    .orderBy("m.created_at")
    .orderBy("o.id");

  return slug === undefined
    ? memberships.execute()
    : memberships.where("o.slug", "=", slug).execute();
}
