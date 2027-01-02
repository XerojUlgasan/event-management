import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { venueSlotRulesEnabled } from "../../utils/venue-slot-rules.js";

// Releasing only lowers a venue's count, so it needs no venue lock. The caller
// holds the booking lock. Backfill must not touch a row once the app releases it.
const releaseActiveSlots = (trx: Transaction<DB>, reason: string) =>
  trx
    .updateTable("venue_reservations")
    .set({
      state: "released",
      release_reason: reason,
      legacy_backfill: false,
      updated_at: new Date(),
    })
    .where("state", "in", ["held", "secured"]);

/** Free the slots of days that stop using them. Other days are untouched. */
export async function releaseDaySlotsData(
  trx: Transaction<DB>,
  eventDayIds: string[],
  reason: string,
) {
  if (venueSlotRulesEnabled() && eventDayIds.length)
    await releaseActiveSlots(trx, reason)
      .where("event_day_id", "in", eventDayIds)
      .execute();
}

/** Free the unpaid holds of a checkout that can no longer buy them. */
export async function releasePaymentHoldsData(
  trx: Transaction<DB>,
  paymentId: string,
  reason: string,
) {
  if (venueSlotRulesEnabled())
    await releaseActiveSlots(trx, reason)
      .where("booking_payment_id", "=", paymentId)
      .where("state", "=", "held")
      .execute();
}

/** Free particular slots that the caller replaces in the same transaction. */
export async function releaseSlotsData(
  trx: Transaction<DB>,
  ids: string[],
  reason: string,
) {
  if (venueSlotRulesEnabled() && ids.length)
    await releaseActiveSlots(trx, reason).where("id", "in", ids).execute();
}
