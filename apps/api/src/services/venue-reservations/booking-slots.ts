import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { config } from "../../env.js";
import {
  findVenueConflict,
  type ProposedVenueSlot,
  type VenueConflict,
} from "./availability.js";

export const venueSlotRulesEnabled = () =>
  config.VENUE_SLOT_RULES_ENABLED === "true";

export class VenueUnavailableError extends Error {
  constructor(public readonly conflict: VenueConflict) {
    super("This venue is unavailable at the requested time.");
  }
}

export class VenueSlotStateError extends Error {}

type BookingSlot = ProposedVenueSlot & {
  venueVersionId: string;
  setupMinutes: number;
  cleanupMinutes: number;
};

type Reservation =
  { state: "held"; paymentId: string; deadline: Date } | { state: "secured" };

/**
 * The caller holds the booking lock. Lock the booking's days before calling
 * this function when the caller also needs quotation or payment locks. A thrown
 * error must escape the transaction so that any earlier payment insert rolls back.
 */
export async function reserveBookingSlots(
  trx: Transaction<DB>,
  organizerId: string,
  bookingId: string,
  reservation: Reservation,
): Promise<void> {
  const days = await trx
    .selectFrom("event_days")
    .select(["id", "starts_at", "ends_at"])
    .where("booking_request_id", "=", bookingId)
    .where("status", "in", ["requested", "scheduled"])
    .orderBy("id")
    .forUpdate()
    .execute();

  if (days.some(({ starts_at, ends_at }) => !starts_at || !ends_at))
    throw new VenueSlotStateError(
      "Enter a start and end time for every event day before continuing.",
    );

  if (!days.length) return;

  const selections = await trx
    .selectFrom("event_days_venue as selection")
    .innerJoin("venue_versions as version", (join) =>
      join
        .onRef("version.id", "=", "selection.venue_version_id")
        .onRef("version.venue_id", "=", "selection.venue_id"),
    )
    .select([
      "selection.event_day_id",
      "selection.venue_id",
      "selection.venue_version_id",
      "version.setup_minutes",
      "version.cleanup_minutes",
    ])
    .where(
      "selection.event_day_id",
      "in",
      days.map(({ id }) => id),
    )
    .where("version.organizer_id", "=", organizerId)
    .orderBy("version.id")
    .forKeyShare("version")
    .execute();

  const existing = await trx
    .selectFrom("venue_reservations")
    .selectAll()
    .where("organizer_id", "=", organizerId)
    .where("booking_request_id", "=", bookingId)
    .where("state", "in", ["held", "secured"])
    .execute();

  const slots: BookingSlot[] = selections.map((selection) => {
    const day = days.find(({ id }) => id === selection.event_day_id)!;

    const setupMinutes = selection.setup_minutes ?? 0;
    const cleanupMinutes = selection.cleanup_minutes ?? 0;

    return {
      eventDayId: day.id,
      venueId: selection.venue_id,
      venueVersionId: selection.venue_version_id,
      setupMinutes,
      cleanupMinutes,
      start: new Date(day.starts_at!.getTime() - setupMinutes * 60_000),
      end: new Date(day.ends_at!.getTime() + cleanupMinutes * 60_000),
    };
  });

  // Never silently replace a paid promise or a live checkout. The caller must
  // reconcile a change through its dedicated move or provider-finality path.
  for (const row of existing) {
    const slot = slots.find(
      (item) =>
        item.eventDayId === row.event_day_id && item.venueId === row.venue_id,
    );

    if (
      !slot ||
      slot.venueVersionId !== row.venue_version_id ||
      +slot.start !== +row.occupied_start ||
      +slot.end !== +row.occupied_end ||
      (row.state === "held" &&
        (reservation.state !== "held" ||
          row.booking_payment_id !== reservation.paymentId))
    )
      throw new VenueSlotStateError(
        "This event has an existing reservation that must be reviewed first.",
      );
  }

  const fresh = slots.filter(
    (slot) =>
      !existing.some(
        (row) =>
          row.event_day_id === slot.eventDayId && row.venue_id === slot.venueId,
      ),
  );

  const conflict = await findVenueConflict(trx, organizerId, fresh);

  if (conflict) throw new VenueUnavailableError(conflict);

  if (!fresh.length) return;

  await trx
    .insertInto("venue_reservations")
    .values(
      fresh.map((slot) => ({
        organizer_id: organizerId,
        booking_request_id: bookingId,
        event_day_id: slot.eventDayId,
        venue_id: slot.venueId,
        venue_version_id: slot.venueVersionId,
        occupied_start: slot.start,
        occupied_end: slot.end,
        setup_minutes: slot.setupMinutes,
        cleanup_minutes: slot.cleanupMinutes,
        state: reservation.state,
        booking_payment_id:
          reservation.state === "held" ? reservation.paymentId : null,
        hold_deadline:
          reservation.state === "held" ? reservation.deadline : null,
        release_reason: null,
      })),
    )
    .execute();
}
