import type { Kysely } from "kysely";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import { listUnsentSubscriptionRemindersData } from "../../data/subscriptions/reminders.js";
import type { DB } from "../../db/types.js";

const graceMs = 168 * 60 * 60 * 1000;

/** Notify owners and admins of reminders that are due. Safe to run repeatedly. */
export async function sendSubscriptionRemindersService(
  db: Kysely<DB>,
  now?: Date,
) {
  const due = await listUnsentSubscriptionRemindersData(db, now);

  for (const { organizer_id, expires_at, kind, id } of due) {
    try {
      await db.transaction().execute((trx) =>
        createNotificationData(
          trx,
          { role: "admin", organizerId: organizer_id },
          id,
          {
            type: "subscription_reminder",
            payload: {
              organizerId: organizer_id,
              kind,
              expiresAt: expires_at.toISOString(),
              graceEndsAt: new Date(
                expires_at.getTime() + graceMs,
              ).toISOString(),
            },
          },
        ),
      );
    } catch {
      // The next sweep retries. Database errors may contain private values.
      console.error("subscription-reminder", { organizerId: organizer_id });
    }
  }
}
