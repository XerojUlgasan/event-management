import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function listAdminOrganizerMembershipsData(
  db: Kysely<DB>,
  userId: string,
  slug?: string,
) {
  const memberships = db
    .selectFrom("organizer_memberships as m")
    .innerJoin("organizers as o", "o.id", "m.organizer_id")
    .select(["o.id", "o.slug", "o.name"])
    .where("m.user_id", "=", userId)
    .where("m.role", "=", "admin")
    .orderBy("m.created_at")
    .orderBy("o.id");

  return slug === undefined
    ? memberships.execute()
    : memberships.where("o.slug", "=", slug).execute();
}
