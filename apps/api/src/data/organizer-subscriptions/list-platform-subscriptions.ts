import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export async function listPlatformSubscriptionsData(db: Kysely<DB>) {
  const rows = await db
    .selectFrom("organizer_subscriptions as s")
    .innerJoin("organizers as o", "o.id", "s.organizer_id")
    .select(["s.organizer_id", "o.name", "s.plan_code", "s.expires_at"])
    .orderBy("o.name")
    .orderBy("o.id")
    .execute();

  return rows.map(({ organizer_id, name, plan_code, expires_at }) => ({
    organizerId: organizer_id,
    organizerName: name,
    planCode: plan_code,
    expiresAt: expires_at?.toISOString() ?? null,
  }));
}
