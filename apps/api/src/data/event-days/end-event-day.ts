import { sql } from "kysely";
import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { expireEventDayQuotationData } from "../quotations/expire-event-day-quotation.js";

export async function endEventDayData(
  db: Transaction<DB>,
  id: string,
  status: "cancelled" | "moved" | "postponed",
  replacementId: string | null,
) {
  await expireEventDayQuotationData(db, id, `event_day_${status}`);
  await sql`update event_days set status=${status},replacement_event_day_id=${replacementId}::uuid,updated_at=now() where id=${id}::uuid`.execute(
    db,
  );
}
