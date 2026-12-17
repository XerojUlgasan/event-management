import { sql } from "kysely";

export function hasBookingSubmissionSource(
  table: string,
  source: "manual" | "storefront",
) {
  return sql<boolean>`exists (
    select 1 from audit_events submission_evidence
    where submission_evidence.organizer_id = ${sql.ref(`${table}.organizer_id`)}
      and submission_evidence.entity_type = 'booking_request'
      and submission_evidence.entity_id = ${sql.ref(`${table}.id`)}
      and submission_evidence.actor_id = ${sql.ref(`${table}.customer_id`)}
      and submission_evidence.created_at = ${sql.ref(`${table}.submitted_at`)}
      and submission_evidence.action = ${`booking_request.submitted_${source}`}
  )`;
}
