import type { BackgroundJobLease } from "../../data/background-jobs/assert-job-lease.js";
import { z } from "zod";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export const backgroundJobSettings = {
  pollIntervalMs: 3_000,
  concurrency: 3,
  leaseMs: 60_000,
  heartbeatMs: 20_000,
} as const;

function defineJob<S extends z.ZodType>(definition: {
  payloadSchema: S;
  dedupeKey: (payload: z.output<S>) => string;
  handler: (
    db: Kysely<DB>,
    payload: z.output<S>,
    signal: AbortSignal,
    lease?: BackgroundJobLease,
  ) => Promise<void>;
  retryDelaysMs: readonly number[];
  timeoutMs: number;
}) {
  return {
    ...definition,
    parse: (payload: unknown) => {
      const parsed = definition.payloadSchema.parse(payload);

      return { payload: parsed, key: definition.dedupeKey(parsed) };
    },
    run: (
      db: Kysely<DB>,
      payload: unknown,
      signal: AbortSignal,
      lease?: BackgroundJobLease,
    ) =>
      definition.handler(
        db,
        definition.payloadSchema.parse(payload),
        signal,
        lease,
      ),
  };
}

const uuid = z.uuid().transform((id) => id.toLowerCase());

const retryDelaysMs = [10_000, 60_000, 300_000] as const;

export const jobDefinitions = {
  send_notification_email: defineJob({
    payloadSchema: z.object({ notificationId: uuid }).strict(),
    dedupeKey: (payload) => payload.notificationId,
    handler: async (db, payload, signal, lease) =>
      (
        await import("./handlers/send-notification-email.js")
      ).sendNotificationEmailJob(db, payload, signal, lease),
    retryDelaysMs,
    timeoutMs: 30_000,
  }),
} as const;

export type BackgroundJobType = keyof typeof jobDefinitions;

export type BackgroundJobPayload<T extends BackgroundJobType> = z.input<
  (typeof jobDefinitions)[T]["payloadSchema"]
>;

export const backgroundJobPolicies = Object.fromEntries(
  Object.entries(jobDefinitions).map(([type, definition]) => [
    type,
    definition.retryDelaysMs,
  ]),
);

export function isBackgroundJobType(type: string): type is BackgroundJobType {
  return Object.hasOwn(jobDefinitions, type);
}

export async function executeJob(
  type: BackgroundJobType,
  payload: unknown,
  db: Kysely<DB>,
  signal: AbortSignal,
  lease?: BackgroundJobLease,
) {
  return jobDefinitions[type].run(db, payload, signal, lease);
}
