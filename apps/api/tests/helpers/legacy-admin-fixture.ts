import type { Pool } from "pg";
import { activateOrganizerSubscription } from "./activate-organizer-subscription.js";
import { testOrganizerId } from "./test-organizer.js";

export async function prepareLegacyOrganizer(pool: Pool) {
  await pool.query(
    "insert into organizers (id, slug, name, published_at) values ($1, 'test-organizer', 'Test Organizer', now()) on conflict (id) do nothing",
    [testOrganizerId],
  );
  await activateOrganizerSubscription(pool, testOrganizerId);
}

export async function grantLegacyAdmin(pool: Pool, userId: string) {
  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'admin') on conflict (organizer_id, user_id) do nothing",
    [testOrganizerId, userId],
  );
}
