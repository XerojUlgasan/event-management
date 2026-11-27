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
