import {
  notificationContentSchema,
  type NotificationContent,
} from "@event-management/contracts/notifications";
import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { BackgroundJobType } from "../../services/background-jobs/job-definitions.js";
import { activeOrganizerManager } from "../auth/can-admin-access-organizer.js";

/** Save the notification, its email record and its send job together. */
export async function createNotificationData(
  trx: Transaction<DB>,
  recipient:
    | { userId: string; organizerId?: string }
    | { role: "admin" | "member"; organizerId: string },
  sourceEventId: string,
  content: NotificationContent,
  options?: { inAppOnly?: boolean },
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

  if (!created.length || options?.inAppOnly) return;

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

  if (!emails.length) return;

  // Skip the shared queue lock. These keys are new, so no other job can conflict,
  // and a caller that holds its own job row would deadlock with that job's heartbeat.
  await trx
    .insertInto("background_jobs")
    .values(
      emails.map(({ notification_id }) => ({
        type: "send_notification_email" satisfies BackgroundJobType,
        dedupe_key: notification_id,
        payload: { notificationId: notification_id },
        organizer_id: created[0]!.organizer_id,
      })),
    )
    .execute();
}
