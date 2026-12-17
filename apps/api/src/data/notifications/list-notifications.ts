import { sql, type Kysely } from "kysely";
import { jsonArrayFrom } from "kysely/helpers/postgres";
import type { DB } from "../../db/types.js";
import { canAdminAccessOrganizer } from "../auth/can-admin-access-organizer.js";
import { visibleNotification } from "./notification-access.js";
import { isOrganizerMember } from "../organizers/storefront-conversation.js";
import { keysetPredicate, utcTimestampSql } from "../../utils/sql-page.js";
import { hasBookingSubmissionSource } from "../booking-requests/submission-source.js";

export function listNotificationsData(
  db: Kysely<DB>,
  userId: string,
  limit: number,
  cursor?: { createdAt: string; id: string },
  organizerId?: string,
) {
  const owned = db
    .selectFrom("notifications")
    .where("recipient_user_id", "=", userId)
    .where(visibleNotification(userId))
    .$if(Boolean(organizerId), (query) =>
      query
        .where("organizer_id", "=", organizerId!)
        .where("type", "=", "booking_request_created")
        .where(sql<boolean>`payload ? 'organizerId'`),
    );

  let page = owned
    .select(["id", "type", "payload", "source_event_id"])
    .select(utcTimestampSql("created_at").as("cursor_created_at"))
    .select(utcTimestampSql("read_at").$castTo<string | null>().as("read_at"))
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .limit(limit + 1);

  if (cursor)
    page = page.where(
      keysetPredicate("created_at", "id", cursor.createdAt, cursor.id, "<"),
    );

  // The page and unread total come from the same database snapshot.
  return db
    .selectNoFrom([
      jsonArrayFrom(page).as("rows"),
      owned
        .where("read_at", "is", null)
        .select(({ fn }) => fn.countAll<string>().as("count"))
        .as("unread_count"),
    ])
    .executeTakeFirstOrThrow();
}

const firstRequestedDay = sql<
  string | null
>`(select min(event_date)::text from event_days
  where booking_request_id = booking_requests.id and status = 'requested')`.as(
  "request_date",
);

export function listNotificationBookingsData(
  db: Kysely<DB>,
  ids: string[],
  viewer: { id: string; role: string },
) {
  if (ids.length === 0) return [];

  let query = db
    .selectFrom("booking_requests")
    .where("submitted_at", "is not", null)
    .select(["id", "event_type", firstRequestedDay])
    .$narrowType<{ event_type: string }>()
    .where("id", "in", ids);

  query = query.where((eb) =>
    eb.or([
      eb.and([
        hasBookingSubmissionSource("booking_requests", "storefront"),
        isOrganizerMember(sql.ref("booking_requests.organizer_id"), viewer.id),
      ]),
      ...(viewer.role === "super_admin"
        ? []
        : [
            eb("customer_id", "=", viewer.id),
            canAdminAccessOrganizer(
              sql.ref("booking_requests.organizer_id"),
              viewer.id,
            ),
          ]),
    ]),
  );

  return query.execute();
}

export function listNotificationQuotationsData(
  db: Kysely<DB>,
  ids: string[],
  recipientId: string,
) {
  if (ids.length === 0) return [];

  return db
    .selectFrom("event_days_quotations as quotations")
    .innerJoin("event_days", "event_days.id", "quotations.event_day_id")
    .innerJoin(
      "booking_requests",
      "booking_requests.id",
      "event_days.booking_request_id",
    )
    .innerJoin("messages", "messages.quotation_id", "quotations.id")
    .innerJoin("conversations", "conversations.id", "messages.conversation_id")
    .where("quotations.id", "in", ids)
    .where("quotations.status", "in", ["sent", "superseded"])
    .where("quotations.sent_at", "is not", null)
    .whereRef("conversations.booking_request_id", "=", "booking_requests.id")
    .whereRef(
      "conversations.organizer_id",
      "=",
      "booking_requests.organizer_id",
    )
    .where("conversations.customer_id", "=", recipientId)
    .where("booking_requests.customer_id", "=", recipientId)
    .where("booking_requests.submitted_at", "is not", null)
    .select([
      "quotations.id",
      "quotations.version",
      "event_days.id as event_day_id",
      "booking_requests.id as booking_request_id",
      "conversations.id as conversation_id",
      "booking_requests.event_type",
      sql<string>`event_days.event_date::text`.as("request_date"),
    ])
    .$narrowType<{ event_type: string }>()
    .execute();
}
