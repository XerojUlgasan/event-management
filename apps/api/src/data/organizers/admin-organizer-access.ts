import { sql, type Kysely } from "kysely";
import { organizerReadableConversation } from "../messages/conversation-access.js";
import type { DB } from "../../db/types.js";
import { activeOrganizerManager } from "../auth/can-admin-access-organizer.js";
import { hasBookingSubmissionSource } from "../booking-requests/submission-source.js";

export function organizerAdminMembership(
  userId: string,
  organizerColumn: string,
) {
  return sql<boolean>`exists (
    select 1 from organizer_memberships membership
    where membership.organizer_id = ${sql.ref(organizerColumn)}
      and membership.user_id = ${userId}
      and ${activeOrganizerManager("membership")}
  )`;
}

export function managedBookingScope(
  userId: string,
  table = "booking_requests",
) {
  return sql<boolean>`${organizerAdminMembership(userId, table + ".organizer_id")}
    and ${hasBookingSubmissionSource(table, "manual")}`;
}

export function managedConversationScope(userId: string, table = "c") {
  return sql<boolean>`${organizerAdminMembership(userId, table + ".organizer_id")}
    and ${organizerReadableConversation(table)}
    and (${sql.ref(table + ".booking_request_id")} is null or exists (
      select 1 from booking_requests inquiry
      where inquiry.id = ${sql.ref(table + ".booking_request_id")}
        and inquiry.organizer_id = ${sql.ref(table + ".organizer_id")}
        and inquiry.customer_id = ${sql.ref(table + ".customer_id")}
        and inquiry.submitted_at is not null
        and ${hasBookingSubmissionSource("inquiry", "manual")}
    ))`;
}

export function findManagedBooking(db: Kysely<DB>, id: string, userId: string) {
  return db
    .selectFrom("booking_requests")
    .select("id")
    .where("id", "=", id)
    .where(managedBookingScope(userId))
    .executeTakeFirst();
}

export function findManagedEventDay(
  db: Kysely<DB>,
  id: string,
  userId: string,
) {
  return db
    .selectFrom("event_days as day")
    .innerJoin(
      "booking_requests as booking",
      "booking.id",
      "day.booking_request_id",
    )
    .select("day.id")
    .where("day.id", "=", id)
    .where(managedBookingScope(userId, "booking"))
    .executeTakeFirst();
}
