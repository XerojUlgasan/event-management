import type { Pool } from "pg";

// Organizer writes and public pages need a subscription that has not expired.
export async function activateOrganizerSubscription(
  db: Pick<Pool, "query">,
  organizerId: string,
  { expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) } = {},
) {
  await db.query(
    `insert into organizer_subscriptions (organizer_id, plan_code, expires_at)
     values ($1, 'starter', $2)
     on conflict (organizer_id) do update
     set plan_code = excluded.plan_code, expires_at = excluded.expires_at`,
    [organizerId, expiresAt],
  );
}
