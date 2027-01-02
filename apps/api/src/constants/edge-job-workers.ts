import type { BackgroundJobType } from "../services/background-jobs/job-definitions.js";

export const workerTokenHeader = "x-clemora-worker-token";

export const edgeJobWorkers = {
  emails: {
    path: "/_internal/notification-emails",
    secret: "clemora_notification_email_worker_signing",
    scheduleName: "clemora-notification-emails",
    interval: "10 seconds",
    jobTypes: ["send_notification_email"],
  },
  // A sweep with no queued job to wait for, so it runs on every tick.
  reminders: {
    path: "/_internal/subscription-reminders",
    secret: "clemora_subscription_reminder_worker_signing",
    scheduleName: "clemora-subscription-reminders",
    interval: "*/15 * * * *",
    jobTypes: [],
  },
  // Also a sweep. It returns at once while the venue slot rules are off.
  venueHolds: {
    path: "/_internal/venue-holds",
    secret: "clemora_venue_hold_worker_signing",
    scheduleName: "clemora-venue-holds",
    interval: "* * * * *",
    jobTypes: [],
  },
} as const satisfies Record<
  string,
  {
    path: string;
    secret: string;
    scheduleName: string;
    interval: string;
    jobTypes: readonly BackgroundJobType[];
  }
>;

export type EdgeJobWorker =
  (typeof edgeJobWorkers)[keyof typeof edgeJobWorkers];
