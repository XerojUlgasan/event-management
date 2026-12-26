import { sql } from "kysely";

/**
 * True once server time reaches the organizer's saved expiry. Organizers with
 * no subscription row or no expiry date never had a term end, so they stay open.
 *
 * @param organizerId Column reference (e.g. "organizers.id") holding the owner.
 */
export function subscriptionExpired(organizerId: string) {
  return sql<boolean>`exists (
    select 1 from organizer_subscriptions expired_term
    where expired_term.organizer_id = ${sql.ref(organizerId)}
      and expired_term.expires_at <= statement_timestamp()
  )`;
}

/** Published and not expired. Publication settings are never changed by expiry. */
export function publiclyVisibleOrganizer(alias: string) {
  return sql<boolean>`(
    ${sql.ref(`${alias}.published_at`)} is not null
    and not ${subscriptionExpired(`${alias}.id`)}
  )`;
}
