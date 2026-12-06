import { sql, type Expression } from "kysely";
import { organizerStaffPredicate } from "../../utils/ai-handoff.js";

export function storefrontConversation(table: string) {
  return sql<boolean>`(${organizerStaffPredicate(table + ".ai_handoff")} or exists (
    select 1 from booking_requests inquiry
    where inquiry.id = ${sql.ref(`${table}.booking_request_id`)}
      and inquiry.organizer_id = ${sql.ref(`${table}.organizer_id`)}
      and inquiry.customer_id = ${sql.ref(`${table}.customer_id`)}
      and inquiry.submitted_at is not null
      and inquiry.submission_key is not null
  ))`;
}

export function isOrganizerMember(
  organizerId: Expression<string>,
  userId: string,
) {
  return sql<boolean>`exists (
    select 1 from organizer_memberships membership
    where membership.organizer_id = ${organizerId}
      and membership.user_id = ${userId}::uuid
  )`;
}
