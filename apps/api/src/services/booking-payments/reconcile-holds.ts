import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { venueSlotRulesEnabled } from "../../utils/venue-slot-rules.js";
import { reconcileBookingCheckouts } from "./fulfill.js";

const concurrency = 5;

// Each booking can wait on two provider requests of 8 seconds. Starting no new
// one after this keeps a sweep inside the 125-second Edge deadline.
const startBudgetMs = 90_000;

/**
 * Ask Xendit about checkouts that passed their deadline while holding a venue
 * slot, so an abandoned checkout is settled without a webhook or a page visit.
 * Safe to run repeatedly and at the same time as a webhook. An unanswered or
 * still open session keeps its hold until a later sweep.
 */
export async function reconcileVenueHoldsService(
  db: Kysely<DB>,
  signal?: AbortSignal,
) {
  if (!venueSlotRulesEnabled()) return;

  // Random order, so stuck checkouts cannot push out the others when the time
  // budget runs out.
  const due = await db
    .selectFrom("booking_payments as payment")
    .select("payment.booking_request_id as bookingId")
    .where("payment.status", "=", "pending")
    .where("payment.checkout_expires_at", "<=", new Date())
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("venue_reservations as slot")
          .select("slot.id")
          .whereRef("slot.booking_payment_id", "=", "payment.id")
          .where("slot.state", "=", "held"),
      ),
    )
    .groupBy("payment.booking_request_id")
    .orderBy(sql`random()`)
    .execute();

  const stopAt = Date.now() + startBudgetMs;

  const work = async () => {
    while (due.length && Date.now() < stopAt && !signal?.aborted) {
      const next = due.pop()!;

      try {
        await reconcileBookingCheckouts(db, next.bookingId);
      } catch {
        // Database errors may contain private values.
        console.error("Could not reconcile a venue hold", next);
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, work));
}
