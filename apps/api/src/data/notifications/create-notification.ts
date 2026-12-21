import {
  notificationContentSchema,
  type NotificationContent,
} from "@event-management/contracts/notifications";
import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { activeOrganizerManager } from "../auth/can-admin-access-organizer.js";

export function createNotificationData(
  trx: Transaction<DB>,
  recipient:
    | { userId: string; organizerId?: string }
    | { role: "admin" | "member"; organizerId: string },
  sourceEventId: string,
  content: NotificationContent,
) {
  const { type, payload } = notificationContentSchema.parse(content);
  const users = trx.selectFrom("users");
  const organizerId = recipient.organizerId;

  const recipients =
    "userId" in recipient
      ? users.where("id", "=", recipient.userId)
      : users
          .$if(recipient.role === "admin", (query) =>
            query.where("role", "!=", "super_admin"),
          )
          .where(
            "id",
            "in",
            trx
              .selectFrom("organizer_memberships")
              .select("user_id")
              .where("organizer_id", "=", recipient.organizerId)
              .$if(recipient.role === "admin", (query) =>
                query.where(activeOrganizerManager("organizer_memberships")),
              ),
          );

  return trx
    .insertInto("notifications")
    .columns([
      "organizer_id",
      "recipient_user_id",
      "type",
      "source_event_id",
      "payload",
    ])
    .expression(
      recipients.select([
        (organizerId
          ? sql<string>`${organizerId}::uuid`
          : sql<string>`nullif(current_setting('clemora.organizer_id', true), '')::uuid`
        ).as("organizer_id"),
        "id",
        sql<NotificationContent["type"]>`${type}::public.notification_type`.as(
          "type",
        ),
        sql<string>`${sourceEventId}::uuid`.as("source_event_id"),
        sql<string>`${JSON.stringify(payload)}::jsonb`.as("payload"),
      ]),
    )
    .onConflict((conflict) =>
      conflict
        .columns([
          "organizer_id",
          "recipient_user_id",
          "type",
          "source_event_id",
        ])
        .doNothing(),
    )
    .execute();
}
