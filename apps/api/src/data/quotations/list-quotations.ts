import { sql } from "kysely";
import { findLatestSentQuotation } from "./find-quotation.js";
import type { Database } from "./quotation-revision.js";

export const latestDeliveredQuoteData = findLatestSentQuotation;

export async function latestQuoteVersionData(db: Database, eventDayId: string) {
  const row = await db
    .selectFrom("event_days_quotations")
    .select(sql<number>`coalesce(max(version), 0)::int`.as("version"))
    .where("event_day_id", "=", eventDayId)
    .executeTakeFirstOrThrow();

  return row.version;
}
