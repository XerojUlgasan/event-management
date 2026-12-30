import { z } from "zod";

const uuid = z.uuid().toLowerCase();

const isoDate = z.iso.date();

export const dailyCapacityAdvisorySchema = z.strictObject({
  venueId: uuid,
  venueName: z.string().nullable(),
  date: isoDate,
  count: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  projectedCount: z.number().int().nonnegative(),
  acknowledgement: z.string().min(1),
});

export type DailyCapacityAdvisory = z.infer<typeof dailyCapacityAdvisorySchema>;

// Read model for the planning venue section: the limit may be unset.
export const dailyCapacityStatusSchema = z.strictObject({
  venueId: uuid,
  venueName: z.string().nullable(),
  date: isoDate,
  count: z.number().int().nonnegative(),
  limit: z.number().int().positive().nullable(),
  projectedCount: z.number().int().nonnegative(),
  acknowledgement: z.string().min(1).nullable(),
});

export type DailyCapacityStatus = z.infer<typeof dailyCapacityStatusSchema>;

export const acknowledgedDailyCapacitySchema = z
  .array(z.string().trim().min(1).max(300))
  .max(1000);

export type AcknowledgedDailyCapacity = z.infer<
  typeof acknowledgedDailyCapacitySchema
>;

export function dailyCapacityAcknowledgement(
  advisory: Pick<
    DailyCapacityAdvisory,
    "venueId" | "date" | "count" | "limit" | "projectedCount"
  >,
) {
  return [
    advisory.venueId.toLowerCase(),
    advisory.date,
    advisory.count,
    advisory.limit,
    advisory.projectedCount,
  ].join(":");
}

export function isOverDailyLimit(
  advisory: Pick<DailyCapacityAdvisory, "count" | "projectedCount" | "limit">,
) {
  return (
    advisory.projectedCount > advisory.count &&
    advisory.projectedCount > advisory.limit
  );
}

export function overLimitAdvisories(
  advisories: readonly DailyCapacityAdvisory[],
) {
  return advisories.filter(isOverDailyLimit);
}

export function unacknowledgedAdvisories(
  advisories: readonly DailyCapacityAdvisory[],
  acknowledged: readonly string[] | undefined,
) {
  const tokens = new Set((acknowledged ?? []).map((token) => token.trim()));

  return overLimitAdvisories(advisories).filter(
    (advisory) => !tokens.has(advisory.acknowledgement),
  );
}

export function dailyCapacityWarning(advisory: DailyCapacityAdvisory) {
  const venue = advisory.venueName ?? "This venue";

  return `Daily booking limit reached for ${venue} on ${advisory.date}: ${advisory.count} of ${advisory.limit} booked. Proceeding will bring the total to ${advisory.projectedCount}.`;
}
