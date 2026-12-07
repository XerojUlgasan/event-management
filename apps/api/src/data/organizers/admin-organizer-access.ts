import { sql, type Kysely } from "kysely";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import type { DB } from "../../db/types.js";
import { activeOrganizerManager } from "../auth/can-admin-access-organizer.js";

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
    and ${sql.ref(table + ".submission_key")} is null`;
}

export function managedConversationScope(userId: string, table = "c") {
  return sql<boolean>`${organizerAdminMembership(userId, table + ".organizer_id")}
    and not ${organizerAssistantPredicate(table + ".ai_handoff")}
    and not exists (
      select 1 from booking_requests inquiry
      where inquiry.id = ${sql.ref(table + ".booking_request_id")}
        and inquiry.submission_key is not null
    )`;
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
    .selectFrom("events_day as day")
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
