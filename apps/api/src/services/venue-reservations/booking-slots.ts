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

export function organizerVenueConflict(error: VenueUnavailableError) {
  const { venueId, eventDayId, start, end, taken, limit } = error.conflict;

  return {
    venueId,
    eventDayId,
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
    taken,
    limit,
  };
}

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

/** Called with the booking, days, quotation and payment locked, in that order. */
export async function securePaymentSlots(
  trx: Transaction<DB>,
  organizerId: string,
  bookingId: string,
  paymentId: string,
  allowReacquire: boolean,
): Promise<boolean> {
  const rows = await trx
    .selectFrom("venue_reservations")
    .selectAll()
    .where("organizer_id", "=", organizerId)
    .where("booking_request_id", "=", bookingId)
    .where("booking_payment_id", "=", paymentId)
    .where("state", "in", ["held", "released"])
    .orderBy("event_day_id")
    .execute();

  if (!rows.length) {
    const selected = await trx
      .selectFrom("event_days as day")
      .innerJoin(
        "event_days_venue as selection",
        "selection.event_day_id",
        "day.id",
      )
      .select("day.id")
      .where("day.booking_request_id", "=", bookingId)
      .where("day.status", "in", ["requested", "scheduled"])
      .executeTakeFirst();

    return !selected;
  }

  const days = await trx
    .selectFrom("event_days as day")
    .leftJoin(
      "event_days_venue as selection",
      "selection.event_day_id",
      "day.id",
    )
    .select([
      "day.id",
      "day.status",
      "day.starts_at",
      "day.ends_at",
      "selection.venue_id",
      "selection.venue_version_id",
    ])
    .where("day.booking_request_id", "=", bookingId)
    .where(
      "day.id",
      "in",
      rows.map(({ event_day_id }) => event_day_id),
    )
    .execute();

  const matches = rows.every((row) => {
    const day = days.find(({ id }) => id === row.event_day_id);

    return (
      day &&
      ["requested", "scheduled"].includes(day.status) &&
      day.venue_id === row.venue_id &&
      day.venue_version_id === row.venue_version_id &&
      day.starts_at &&
      day.ends_at &&
      +day.starts_at - row.setup_minutes * 60_000 === +row.occupied_start &&
      +day.ends_at + row.cleanup_minutes * 60_000 === +row.occupied_end
    );
  });

  if (!matches) return false;

  await trx
    .updateTable("venue_reservations")
    .set({ state: "secured" })
    .where("booking_payment_id", "=", paymentId)
    .where("state", "=", "held")
    .execute();

  const released = rows.filter(({ state }) => state === "released");

  if (released.length) {
    if (!allowReacquire) return false;

    const active = await trx
      .selectFrom("venue_reservations")
      .select("id")
      .where(
        "event_day_id",
        "in",
        released.map(({ event_day_id }) => event_day_id),
      )
      .where("state", "in", ["held", "secured"])
      .executeTakeFirst();

    if (active) return false;

    // Acquiring these FK locks before venue locks avoids an inverted lock order.
    await trx
      .selectFrom("venue_versions")
      .select("id")
      .where("organizer_id", "=", organizerId)
      .where("id", "in", [
        ...new Set(released.map(({ venue_version_id }) => venue_version_id)),
      ])
      .orderBy("id")
      .forKeyShare()
      .execute();

    const conflict = await findVenueConflict(
      trx,
      organizerId,
      released.map((row) => ({
        eventDayId: row.event_day_id,
        venueId: row.venue_id,
        start: row.occupied_start,
        end: row.occupied_end,
      })),
    );

    if (conflict) return false;

    await trx
      .insertInto("venue_reservations")
      .values(
        released.map((row) => ({
          organizer_id: row.organizer_id,
          booking_request_id: row.booking_request_id,
          event_day_id: row.event_day_id,
          venue_id: row.venue_id,
          venue_version_id: row.venue_version_id,
          occupied_start: row.occupied_start,
          occupied_end: row.occupied_end,
          setup_minutes: row.setup_minutes,
          cleanup_minutes: row.cleanup_minutes,
          state: "secured",
          booking_payment_id: paymentId,
          hold_deadline: null,
          release_reason: null,
        })),
      )
      .execute();
  }

  return true;
}
