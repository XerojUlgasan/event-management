import { sql, type Expression } from "kysely";
import { hasBookingSubmissionSource } from "../booking-requests/submission-source.js";

export function storefrontConversation(table: string) {
  return sql<boolean>`exists (
    select 1 from booking_requests inquiry
    where inquiry.id = ${sql.ref(`${table}.booking_request_id`)}
      and inquiry.organizer_id = ${sql.ref(`${table}.organizer_id`)}
      and inquiry.customer_id = ${sql.ref(`${table}.customer_id`)}
      and inquiry.submitted_at is not null
      and ${hasBookingSubmissionSource("inquiry", "storefront")}
  )`;
}

export function isOrganizerMember(
  organizerId: Expression<string | null>,
  userId: string,
) {
  return sql<boolean>`exists (
    select 1 from organizer_memberships membership
    where membership.organizer_id = ${organizerId}
      and membership.user_id = ${userId}::uuid
  )`;
}
