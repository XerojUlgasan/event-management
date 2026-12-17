import type { Insertable, Transaction } from "kysely";
import type { DB, EventDaysQuotations } from "../../db/types.js";

export const createQuotationData = (
  db: Transaction<DB>,
  values: Insertable<EventDaysQuotations>,
) =>
  db
    .insertInto("event_days_quotations")
    .values(values)
    .returningAll()
    .executeTakeFirstOrThrow();
