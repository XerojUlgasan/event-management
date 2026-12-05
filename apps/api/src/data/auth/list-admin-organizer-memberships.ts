import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function listAdminOrganizerMembershipsData(
  db: Kysely<DB>,
  userId: string,
  slug?: string,
) {
  const memberships = db
    .selectFrom("organizer_memberships as m")
    .innerJoin("organizers as o", "o.id", "m.organizer_id")
    .leftJoin("organizer_onboardings as onboarding", (join) =>
      join
        .onRef("onboarding.organizer_id", "=", "o.id")
        .onRef("onboarding.user_id", "=", "m.user_id"),
    )
    .select([
      "o.id",
      "o.slug",
      "o.name",
      sql<boolean>`o.published_at is not null`.as("isPublic"),
      sql<boolean>`onboarding.user_id is not null and onboarding.business_named_at is null`.as(
        "setupRequired",
      ),
    ])
    .where("m.user_id", "=", userId)
    .where("m.role", "=", "admin")
    .orderBy("m.created_at")
    .orderBy("o.id");

  return slug === undefined
    ? memberships.execute()
    : memberships.where("o.slug", "=", slug).execute();
}
