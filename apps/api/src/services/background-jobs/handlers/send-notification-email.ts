import type { Kysely } from "kysely";
import type { BackgroundJobLease } from "../../../data/background-jobs/assert-job-lease.js";
import type { DB } from "../../../db/types.js";
import { sendNotificationEmailService } from "../../notifications/send-notification-email.js";

export function sendNotificationEmailJob(
  db: Kysely<DB>,
  payload: { notificationId: string },
  signal: AbortSignal,
  lease?: BackgroundJobLease,
) {
  return sendNotificationEmailService(
    db,
    payload.notificationId,
    signal,
    lease,
  );
}
