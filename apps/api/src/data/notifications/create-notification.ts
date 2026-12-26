import {
  notificationContentSchema,
  type NotificationContent,
} from "@event-management/contracts/notifications";
import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { enqueueNewBackgroundJobsService } from "../../services/background-jobs/enqueue-job.js";
import { activeOrganizerManager } from "../auth/can-admin-access-organizer.js";

/**
 * Save the notification, its email record and its send job together.
 * Call it last in a transaction: enqueueing holds the shared queue lock until commit.
 */
export async function createNotificationData(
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

  const created = await trx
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
    .returning(["id", "organizer_id"])
    .execute();

  if (!created.length) return;

  // Every member can see a storefront inquiry, but only managers are emailed.
  const emails = await trx
    .insertInto("notification_emails")
    .columns(["notification_id", "recipient_email"])
    .expression(
      trx
        .selectFrom("notifications")
        .innerJoin("users", "users.id", "notifications.recipient_user_id")
        .where(
          "notifications.id",
          "in",
          created.map(({ id }) => id),
        )
        .$if("role" in recipient, (query) =>
          query
            .where("users.role", "!=", "super_admin")
            .where(
              "users.id",
              "in",
              trx
                .selectFrom("organizer_memberships")
                .select("user_id")
                .where("organizer_id", "=", created[0]!.organizer_id)
                .where(activeOrganizerManager("organizer_memberships")),
            ),
        )
        .select(["notifications.id", "users.email"]),
    )
    .returning("notification_id")
    .execute();

  await enqueueNewBackgroundJobsService(
    trx,
    "send_notification_email",
    emails.map(({ notification_id }) => ({ notificationId: notification_id })),
    created[0]!.organizer_id,
  );
}
