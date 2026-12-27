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
