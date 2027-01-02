import "dotenv/config";
import { db } from "../db/client.js";
import { backgroundJobSettings } from "../services/background-jobs/job-definitions.js";
import { runBackgroundJobsWorker } from "../services/background-jobs/run-worker.js";
import { waitForWorkerDelay } from "../services/background-jobs/wait-for-worker-delay.js";
import { reconcileVenueHoldsService } from "../services/booking-payments/reconcile-holds.js";
import { sendSubscriptionRemindersService } from "../services/subscriptions/send-subscription-reminders.js";

const controller = new AbortController();

const stop = () => controller.abort();

process.once("SIGINT", stop);
process.once("SIGTERM", stop);

// The next wait starts after a sweep ends, so sweeps never overlap.
async function repeat(name: string, sweep: () => Promise<void>) {
  while (!controller.signal.aborted) {
    await sweep().catch(() => {
      console.error(`${name} sweep failed.`);
    });
    await waitForWorkerDelay(60_000, controller.signal);
  }
}

const sweeps = [
  repeat("Subscription reminder", () => sendSubscriptionRemindersService(db)),
  repeat("Venue hold", () => reconcileVenueHoldsService(db, controller.signal)),
];

try {
  console.info(
    `Background job worker started (polling every ${backgroundJobSettings.pollIntervalMs} ms).`,
  );
  await runBackgroundJobsWorker(db, { signal: controller.signal });
} catch {
  console.error("Background job worker stopped unexpectedly.");
  process.exitCode = 1;
} finally {
  stop();
  await Promise.all(sweeps);
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
  await db.destroy();
}
