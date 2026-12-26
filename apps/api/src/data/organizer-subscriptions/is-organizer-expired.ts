import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { subscriptionExpired } from "./subscription-expiry.js";

export async function isOrganizerExpiredData(
  db: Kysely<DB>,
  organizerId: string,
) {
  const row = await db
    .selectFrom("organizers")
    .select(subscriptionExpired("organizers.id").as("expired"))
    .where("id", "=", organizerId)
    .executeTakeFirst();

  return row?.expired ?? false;
}
