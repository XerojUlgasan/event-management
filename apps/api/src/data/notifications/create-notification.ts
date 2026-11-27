import {
  notificationContentSchema,
  type NotificationContent,
} from "@event-management/contracts/notifications";
import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export function createNotificationData(
  trx: Transaction<DB>,
  recipient: { userId: string } | { role: "admin" },
  sourceEventId: string,
  content: NotificationContent,
) {
  const { type, payload } = notificationContentSchema.parse(content);
  const users = trx.selectFrom("users");
  const recipients =
    "userId" in recipient
      ? users.where("id", "=", recipient.userId)
      : users.where(sql<boolean>`
          (gather_organizer_access.current_organizer_id() is null and users.role = ${recipient.role})
          or exists (
            select 1 from organizer_memberships
            where organizer_memberships.organizer_id = gather_organizer_access.current_organizer_id()
              and organizer_memberships.user_id = users.id
              and organizer_memberships.role = ${recipient.role}
          )
        `);

  return trx
    .insertInto("notifications")
    .columns(["recipient_user_id", "type", "source_event_id", "payload"])
    .expression(
      recipients.select([
        "id",
        sql<string>`${type}::text`.as("type"),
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
