import { sql, type Kysely } from "kysely";
import {
  assertBackgroundJobLeaseData,
  type BackgroundJobLease,
} from "../../data/background-jobs/assert-job-lease.js";
import { canAdminAccessOrganizer } from "../../data/auth/can-admin-access-organizer.js";
import type { DB } from "../../db/types.js";
import { quotationDeadline } from "../booking-payments/deadline.js";
import { buildNotificationEmail } from "./build-notification-email.js";
import { sendWithResend } from "./resend.js";

// Access can end while an email waits in the queue.
async function isManager(db: Kysely<DB>, organizerId: string, userId: string) {
  const { allowed } = await db
    .selectNoFrom(
      canAdminAccessOrganizer(sql`${organizerId}::uuid`, userId).as("allowed"),
    )
    .executeTakeFirstOrThrow();

  return allowed;
}

export async function sendNotificationEmailService(
  db: Kysely<DB>,
  notificationId: string,
  signal: AbortSignal,
  lease?: BackgroundJobLease,
) {
  const row = await db
    .selectFrom("notification_emails as email")
    .innerJoin(
      "notifications as notification",
      "notification.id",
      "email.notification_id",
    )
    .innerJoin(
      "organizers as organizer",
      "organizer.id",
      "notification.organizer_id",
    )
    .select([
      "email.recipient_email",
      "email.sent_at",
      "notification.type",
      "notification.payload",
      "notification.source_event_id",
      "notification.organizer_id",
      "notification.recipient_user_id",
      "organizer.name as organizer_name",
    ])
    .where("email.notification_id", "=", notificationId)
    .executeTakeFirst();

  if (!row || row.sent_at) return;

  let resendEmailId: string | null;

  try {
    const built = await buildNotificationEmail(db, row);

    if (!built) return;

    const { audience, ...email } = built;

    if (
      audience === "organizer" &&
      !(await isManager(db, row.organizer_id, row.recipient_user_id))
    )
      return;

    if (row.type === "quotation_sent") {
      // Rendering reads several tables, so check the source quotation again.
      const quote = await db
        .selectFrom("booking_quotations")
        .select(["sent_at", "expiry_days"])
        .where("id", "=", row.source_event_id)
        .where("status", "=", "sent")
        .where("customer_response", "is", null)
        .where("withdrawn_at", "is", null)
        .executeTakeFirst();

      if (!quote?.sent_at) return;

      const deadline = quotationDeadline(quote);

      if (deadline && deadline.getTime() <= Date.now()) return;
    }

    signal.throwIfAborted();
    resendEmailId = await sendWithResend(
      { ...email, to: row.recipient_email },
      notificationId,
      signal,
    );
  } catch (error) {
    // The queue saves only a generic failure, so log the setting or provider error.
    console.error("notification-email", {
      notificationId,
      reason: error instanceof Error ? error.message : "unknown",
    });
    throw error;
  }

  await db.transaction().execute(async (trx) => {
    if (lease) await assertBackgroundJobLeaseData(trx, lease, signal);

    await trx
      .updateTable("notification_emails")
      .set({ resend_email_id: resendEmailId, sent_at: new Date() })
      .where("notification_id", "=", notificationId)
      .where("sent_at", "is", null)
      .execute();
  });
}
