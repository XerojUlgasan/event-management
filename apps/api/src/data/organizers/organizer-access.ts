import type { Kysely, Selectable } from "kysely";
import type { DB, Users } from "../../db/types.js";

export function findOrganizer(db: Kysely<DB>, slug: string) {
  return db
    .selectFrom("organizers")
    .select(["id", "slug", "name"])
    .where("slug", "=", slug)
    .executeTakeFirst();
}

export async function withOrganizerRole(
  db: Kysely<DB>,
  organizerId: string | undefined,
  user: Selectable<Users>,
): Promise<Selectable<Users>> {
  if (!organizerId) return user;

  const membership = await db
    .selectFrom("organizer_memberships")
    .select("role")
    .where("organizer_id", "=", organizerId)
    .where("user_id", "=", user.id)
    .executeTakeFirst();

  return { ...user, role: membership?.role === "admin" ? "admin" : "customer" };
}

export function listAdminOrganizers(db: Kysely<DB>, userId: string) {
  return db
    .selectFrom("organizer_memberships")
    .innerJoin(
      "organizers",
      "organizers.id",
      "organizer_memberships.organizer_id",
    )
    .select(["organizers.slug", "organizers.name"])
    .where("organizer_memberships.user_id", "=", userId)
    .where("organizer_memberships.role", "=", "admin")
    .orderBy("organizers.name")
    .orderBy("organizers.slug")
    .execute();
}
