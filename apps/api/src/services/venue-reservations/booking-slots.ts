import type { Kysely, Selectable, Transaction } from "kysely";
import type { DB, VenueReservations } from "../../db/types.js";
import {
  releaseDaySlotsData,
  releasePaymentHoldsData,
  releaseSlotsData,
} from "../../data/venue-reservations/release-venue-slots.js";
import { venueSlotRulesEnabled } from "../../utils/venue-slot-rules.js";
import {
  findVenueConflict,
  type ProposedVenueSlot,
  type VenueConflict,
} from "./availability.js";

// Throw these out of the transaction, so that nothing it wrote is kept and the
// original slots stay as they were.
export class VenueUnavailableError extends Error {
  constructor(public readonly conflict: VenueConflict) {
    super("This venue is unavailable at the requested time.");
  }
}

/** The message describes only the caller's own booking, so anyone may read it. */
export class VenueSlotStateError extends Error {}

function organizerVenueConflict({ conflict }: VenueUnavailableError) {
  const { venueId, eventDayId, start, end, taken, requested, limit } = conflict;

  return {
    venueId,
    eventDayId,
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
    taken,
    requested,
    limit,
  };
}

export type OrganizerVenueConflict = ReturnType<typeof organizerVenueConflict>;

export type OrganizerSlotFailure = {
  error: string;
  status: 409;
  venueConflict?: OrganizerVenueConflict;
};

/** Organizers see the full time and count. Other errors are rethrown. */
export function organizerSlotFailure(cause: unknown): OrganizerSlotFailure {
  if (cause instanceof VenueUnavailableError)
    return {
      error:
        "This venue is full at the requested time. Choose another time, date or venue.",
      status: 409,
      venueConflict: organizerVenueConflict(cause),
    };

  if (cause instanceof VenueSlotStateError)
    return { error: cause.message, status: 409 };

  throw cause;
}

/** Customers never learn the count or that another booking is the cause. */
export function customerSlotFailure(cause: unknown) {
  if (cause instanceof VenueUnavailableError)
    return {
      message:
        "This venue is unavailable at the requested time. Contact the organizer to arrange another time, date, or venue.",
      status: 409 as const,
    };

  if (cause instanceof VenueSlotStateError)
    return { message: cause.message, status: 409 as const };

  throw cause;
}

/** When a venue is full, undo the whole change and answer with `onFailure`. */
export const slotTransaction = <Result, Failure>(
  db: Kysely<DB>,
  onFailure: (cause: unknown) => Failure,
  run: (trx: Transaction<DB>) => Promise<Result>,
): Promise<Result | Failure> => db.transaction().execute(run).catch(onFailure);

type BookingSlot = ProposedVenueSlot & {
  venueVersionId: string;
  setupMinutes: number;
  cleanupMinutes: number;
};

type SlotDay = { id: string; starts_at: Date | null; ends_at: Date | null };

type ReservationRow = Selectable<VenueReservations>;

type Reservation =
  | { state: "held"; paymentId: string; deadline: Date }
  | { state: "secured"; paymentId?: string | null };

const missingTimes =
  "Enter a start and end time for every event day before continuing.";

/** The venue time each day needs now. Days without a catalog venue need none. */
async function loadSlots(
  trx: Transaction<DB>,
  organizerId: string,
  days: readonly SlotDay[],
): Promise<BookingSlot[]> {
  if (!days.length) return [];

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
    .execute();

  return selections.map((selection) => {
    const day = days.find(({ id }) => id === selection.event_day_id)!;

    if (!day.starts_at || !day.ends_at)
      throw new VenueSlotStateError(missingTimes);

    // Blank buffers count as zero.
    const setupMinutes = selection.setup_minutes ?? 0;
    const cleanupMinutes = selection.cleanup_minutes ?? 0;

    return {
      eventDayId: day.id,
      venueId: selection.venue_id,
      venueVersionId: selection.venue_version_id,
      setupMinutes,
      cleanupMinutes,
      start: new Date(day.starts_at.getTime() - setupMinutes * 60_000),
      end: new Date(day.ends_at.getTime() + cleanupMinutes * 60_000),
    };
  });
}

const activeSlots = (trx: Transaction<DB>, bookingId: string) =>
  trx
    .selectFrom("venue_reservations")
    .selectAll()
    .where("booking_request_id", "=", bookingId)
    .where("state", "in", ["held", "secured"]);

const sameDayVenue = (row: ReservationRow, slot: BookingSlot) =>
  row.event_day_id === slot.eventDayId && row.venue_id === slot.venueId;

const sameTime = (row: ReservationRow, slot: BookingSlot) =>
  sameDayVenue(row, slot) &&
  row.setup_minutes === slot.setupMinutes &&
  row.cleanup_minutes === slot.cleanupMinutes &&
  +row.occupied_start === +slot.start &&
  +row.occupied_end === +slot.end;

async function insertSlots(
  trx: Transaction<DB>,
  organizerId: string,
  bookingId: string,
  slots: readonly BookingSlot[],
  reservation: Reservation,
) {
  if (!slots.length) return;

  await trx
    .insertInto("venue_reservations")
    .values(
      slots.map((slot) => ({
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
        booking_payment_id: reservation.paymentId ?? null,
        hold_deadline:
          reservation.state === "held" ? reservation.deadline : null,
      })),
    )
    .execute();
}

// A venue without a limit is not enforced, so its records never refuse anything.
async function unlimitedVenues(
  trx: Transaction<DB>,
  organizerId: string,
  venueIds: string[],
) {
  if (!venueIds.length) return new Set<string>();

  const rows = await trx
    .selectFrom("venues")
    .select("id")
    .where("organizer_id", "=", organizerId)
    .where("id", "in", venueIds)
    .where("max_simultaneous_events", "is", null)
    .execute();

  return new Set(rows.map(({ id }) => id));
}

/**
 * Pay now holds, and a confirmation without a deposit secures, every day of the
 * booking in one step. Slots the booking already has are kept and counted once.
 * The caller holds the booking lock and any quotation or payment locks.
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
    throw new VenueSlotStateError(missingTimes);

  const slots = await loadSlots(trx, organizerId, days);
  const existing = await activeSlots(trx, bookingId).execute();

  const unlimited = await unlimitedVenues(
    trx,
    organizerId,
    existing.map(({ venue_id }) => venue_id),
  );

  const replaced: string[] = [];

  for (const row of existing) {
    const otherCheckout =
      row.state === "held" &&
      (reservation.state !== "held" ||
        row.booking_payment_id !== reservation.paymentId);

    const changed = !slots.some((slot) => sameTime(row, slot));

    if (!otherCheckout && !changed) continue;

    if (unlimited.has(row.venue_id)) {
      replaced.push(row.id);
      continue;
    }

    if (otherCheckout)
      throw new VenueSlotStateError(
        "A payment is already being processed. Check again in a few minutes.",
      );

    // Day changes keep slots in step, so a difference here is not expected.
    // Never silently replace a paid promise or a live checkout.
    throw new VenueSlotStateError(
      "This event has an existing reservation that must be reviewed first.",
    );
  }

  await releaseSlotsData(trx, replaced, "replaced");

  const fresh = slots.filter(
    (slot) =>
      !existing.some(
        (row) => !replaced.includes(row.id) && sameDayVenue(row, slot),
      ),
  );

  const conflict = await findVenueConflict(trx, organizerId, fresh);

  if (conflict) throw new VenueUnavailableError(conflict);

  await insertSlots(trx, organizerId, bookingId, fresh, reservation);
}

/**
 * Settle the holds of a verified payment. Each hold that still matches its day
 * is secured; any other hold is released. With `reacquire`, slots this payment
 * once held are taken again if they still fit. Returns whether every day that a
 * limit applies to has its slot, so a false result must not authorize the
 * booking.
 *
 * The caller holds the booking, days, quotation and payment locks.
 */
export async function securePaymentSlots(
  trx: Transaction<DB>,
  organizerId: string,
  bookingId: string,
  paymentId: string,
  reacquire: boolean,
): Promise<boolean> {
  const days = await trx
    .selectFrom("event_days")
    .select(["id", "starts_at", "ends_at"])
    .where("booking_request_id", "=", bookingId)
    .where("status", "in", ["requested", "scheduled"])
    .execute();

  const timed = days.filter(({ starts_at, ends_at }) => starts_at && ends_at);

  const slots = await loadSlots(trx, organizerId, timed);
  const held = await activeSlots(trx, bookingId)
    .where("booking_payment_id", "=", paymentId)
    .where("state", "=", "held")
    .execute();

  const matching = held.filter((row) =>
    slots.some((slot) => sameTime(row, slot)),
  );

  if (matching.length)
    await trx
      .updateTable("venue_reservations")
      .set({ state: "secured", updated_at: new Date() })
      .where(
        "id",
        "in",
        matching.map(({ id }) => id),
      )
      .execute();

  await releasePaymentHoldsData(trx, paymentId, "day_changed");

  const active = await activeSlots(trx, bookingId).execute();

  const missing = slots.filter(
    (slot) =>
      !active.some((row) => row.state === "secured" && sameTime(row, slot)),
  );

  // A day that lacks a time cannot be checked against its venue's limit.
  if (timed.length < days.length) {
    const limited = await trx
      .selectFrom("event_days_venue as selection")
      .innerJoin("venues as venue", "venue.id", "selection.venue_id")
      .select("selection.event_day_id")
      .where(
        "selection.event_day_id",
        "in",
        days.filter((day) => !timed.includes(day)).map(({ id }) => id),
      )
      .where("venue.max_simultaneous_events", "is not", null)
      .executeTakeFirst();

    if (limited) return false;
  }

  if (!missing.length) return true;

  if (!reacquire) return false;

  // A newer checkout of this booking may hold the time already. The paid
  // payment takes that hold over, which leaves the venue's count unchanged.
  const own = active.filter(
    (row) =>
      row.state === "held" && missing.some((slot) => sameTime(row, slot)),
  );

  const needed = missing.filter(
    (slot) => !own.some((row) => sameTime(row, slot)),
  );

  const released = await trx
    .selectFrom("venue_reservations")
    .selectAll()
    .where("booking_payment_id", "=", paymentId)
    .where("state", "=", "released")
    .execute();

  const unlimited = await unlimitedVenues(
    trx,
    organizerId,
    needed.map(({ venueId }) => venueId),
  );

  // Otherwise, at a limited venue the payment may buy back only what it once
  // held, at the same time.
  if (
    needed.some(
      (slot) =>
        !unlimited.has(slot.venueId) &&
        (active.some((row) => row.event_day_id === slot.eventDayId) ||
          !released.some((row) => sameTime(row, slot))),
    ) ||
    (await findVenueConflict(trx, organizerId, needed))
  )
    return false;

  await releaseSlotsData(
    trx,
    active
      .filter((row) => needed.some((slot) => sameDayVenue(row, slot)))
      .map(({ id }) => id),
    "replaced",
  );

  if (own.length)
    await trx
      .updateTable("venue_reservations")
      .set({
        state: "secured",
        booking_payment_id: paymentId,
        updated_at: new Date(),
      })
      .where(
        "id",
        "in",
        own.map(({ id }) => id),
      )
      .execute();

  await insertSlots(trx, organizerId, bookingId, needed, {
    state: "secured",
    paymentId,
  });

  return true;
}

/**
 * Keep a day's slot in step after its time, venue or catalog version changed.
 * For a moved day, pass its replacement and the day it replaces, before ending
 * the original. Throws when the new time does not fit, which must undo the whole
 * change so the original slot stays.
 *
 * Planning reserves nothing, so a requested day without a slot stays without
 * one. A hold that no longer matches is released: its quotation is outdated, so
 * a payment can no longer buy this day. A secured slot moves with its day.
 */
export async function syncDaySlot(
  trx: Transaction<DB>,
  eventDayId: string,
  replacedDayId?: string,
): Promise<void> {
  if (!venueSlotRulesEnabled()) return;

  const dayIds = replacedDayId ? [eventDayId, replacedDayId] : [eventDayId];
  const day = await trx
    .selectFrom("event_days as day")
    .innerJoin(
      "booking_requests as booking",
      "booking.id",
      "day.booking_request_id",
    )
    .select([
      "day.id",
      "day.status",
      "day.starts_at",
      "day.ends_at",
      "booking.id as bookingId",
      "booking.organizer_id as organizerId",
    ])
    .where("day.id", "=", eventDayId)
    .executeTakeFirstOrThrow();
  const { bookingId, organizerId } = day;
  const current = await activeSlots(trx, bookingId)
    .where("event_day_id", "in", dayIds)
    .executeTakeFirst();

  if (day.status !== "scheduled" && !current) return;

  const untimedHold =
    current?.state === "held" && (!day.starts_at || !day.ends_at);
  const [slot] = untimedHold ? [] : await loadSlots(trx, organizerId, [day]);

  if (current && slot && sameTime(current, slot)) {
    if (current.venue_version_id !== slot.venueVersionId)
      await trx
        .updateTable("venue_reservations")
        .set({
          venue_version_id: slot.venueVersionId,
          legacy_backfill: false,
          updated_at: new Date(),
        })
        .where("id", "=", current.id)
        .execute();

    return;
  }

  await releaseDaySlotsData(
    trx,
    dayIds,
    replacedDayId ? "day_moved" : "day_changed",
  );

  if (!slot || current?.state === "held") return;

  // Staying inside the time it already had cannot raise the count, so a venue
  // over its lowered limit still allows a shorter event.
  const staysInside =
    current?.venue_id === slot.venueId &&
    current.occupied_start <= slot.start &&
    current.occupied_end >= slot.end;
  const conflict = staysInside
    ? null
    : await findVenueConflict(trx, organizerId, [slot]);

  // A replacement day disappears with this transaction. Name the original.
  if (conflict)
    throw new VenueUnavailableError({
      ...conflict,
      eventDayId: replacedDayId ?? eventDayId,
    });

  await insertSlots(trx, organizerId, bookingId, [slot], {
    state: "secured",
    paymentId: current?.booking_payment_id,
  });
}

/** A day keeps its reservation history, so it can be cancelled but not deleted. */
export async function dayHasSlotHistory(
  trx: Transaction<DB>,
  eventDayId: string,
) {
  return (
    venueSlotRulesEnabled() &&
    Boolean(
      await trx
        .selectFrom("venue_reservations")
        .select("id")
        .where("event_day_id", "=", eventDayId)
        .executeTakeFirst(),
    )
  );
}
