import { sql } from "kysely";
import { findLatestDeliveredQuotation } from "./find-quotation.js";
import type { Database } from "./quotation-revision.js";

export const latestDeliveredQuoteData = findLatestDeliveredQuotation;

export async function latestQuoteVersionData(db: Database, eventDayId: string) {
  const row = await db
    .selectFrom("event_days_quotations as q")
    .innerJoin("booking_quotations as bq", "bq.id", "q.booking_quotation_id")
    .select(sql<number>`coalesce(max(bq.version), 0)::int`.as("version"))
    .where("q.event_day_id", "=", eventDayId)
    .executeTakeFirstOrThrow();

  return row.version;
}
