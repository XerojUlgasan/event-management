import { sql } from "kysely";
import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { outdateEventDayQuotationData } from "../quotations/outdate-event-day-quotation.js";
import { releaseDaySlotsData } from "../venue-reservations/release-venue-slots.js";

export async function endEventDayData(
  db: Transaction<DB>,
  id: string,
  status: "cancelled" | "moved" | "postponed",
  replacementId: string | null,
) {
  await outdateEventDayQuotationData(db, id);
  await sql`update event_days set status=${status},replacement_event_day_id=${replacementId}::uuid,updated_at=now() where id=${id}::uuid`.execute(
    db,
  );
  await releaseDaySlotsData(db, [id], `day_${status}`);
}
