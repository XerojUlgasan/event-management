import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export type OccupiedInterval = {
  start: Date;
  end: Date;
};

export type ProposedVenueSlot = OccupiedInterval & {
  eventDayId: string;
  venueId: string;
};

export type VenueConflict = OccupiedInterval & {
  venueId: string;
  eventDayId: string;
  limit: number;
  taken: number;
};

/**
 * Check all proposed slots together. A hold remains occupied until explicitly
 * released, even after its deadline, because its provider outcome may be unknown.
 * Callers must lock the booking and its relevant day, quotation and payment rows
 * first. This function locks all venues last, in ascending UUID order. Never
 * lock another booking or call a provider after taking these venue locks.
 */
export async function findVenueConflict(
  trx: Transaction<DB>,
  organizerId: string,
  proposed: readonly ProposedVenueSlot[],
  excludedReservationIds: readonly string[] = [],
): Promise<VenueConflict | null> {
  if (!proposed.length) return null;

  const proposedKeys = new Set<string>();

  for (const slot of proposed) {
    if (
      !Number.isFinite(slot.start.getTime()) ||
      !Number.isFinite(slot.end.getTime()) ||
      slot.start >= slot.end
    )
      throw new Error("Invalid venue reservation interval");

    const key = `${slot.venueId}:${slot.eventDayId}`;

    if (proposedKeys.has(key))
      throw new Error("Duplicate proposed event day and venue");

    proposedKeys.add(key);
  }

  const venueIds = [...new Set(proposed.map(({ venueId }) => venueId))].sort();

  const venues = await trx
    .selectFrom("venues")
    .select(["id", "max_simultaneous_events"])
    .where("organizer_id", "=", organizerId)
    .where("id", "in", venueIds)
    .orderBy("id")
    .forNoKeyUpdate()
    .execute();

  if (venues.length !== venueIds.length)
    throw new Error("Venue does not belong to this organizer");

  for (const venue of venues) {
    const limit = venue.max_simultaneous_events;

    if (limit === null) continue;

    const candidates = proposed.filter(({ venueId }) => venueId === venue.id);

    const start = new Date(Math.min(...candidates.map((slot) => +slot.start)));

    const end = new Date(Math.max(...candidates.map((slot) => +slot.end)));

    let query = trx
      .selectFrom("venue_reservations")
      .select(["occupied_start", "occupied_end"])
      .where("organizer_id", "=", organizerId)
      .where("venue_id", "=", venue.id)
      .where("state", "in", ["held", "secured"])
      .where(
        sql<boolean>`tstzrange(occupied_start, occupied_end, '[)') && tstzrange(${start}, ${end}, '[)')`,
      );

    if (excludedReservationIds.length)
      query = query.where("id", "not in", [...excludedReservationIds]);

    const occupied = (await query.execute()).map((row) => ({
      start: row.occupied_start,
      end: row.occupied_end,
    }));

    const conflict = peakConflict(occupied, candidates, limit);

    if (conflict) return { ...conflict, venueId: venue.id, limit };
  }

  return null;
}

/** Ends sort before starts at the same instant: all intervals are [start, end). */
export function peakConflict(
  occupied: readonly OccupiedInterval[],
  proposed: readonly ProposedVenueSlot[],
  limit: number,
): (OccupiedInterval & { eventDayId: string; taken: number }) | null {
  const points = [
    ...occupied.flatMap(({ start, end }) => [
      { at: +start, delta: 1, eventDayId: null },
      { at: +end, delta: -1, eventDayId: null },
    ]),
    ...proposed.flatMap(({ start, end, eventDayId }) => [
      { at: +start, delta: 1, eventDayId },
      { at: +end, delta: -1, eventDayId },
    ]),
  ].sort((a, b) => a.at - b.at || a.delta - b.delta);

  const active = new Set<string>();
  let count = 0;

  for (let i = 0; i < points.length;) {
    const at = points[i]!.at;

    while (i < points.length && points[i]!.at === at) {
      const point = points[i++]!;
      count += point.delta;

      if (point.eventDayId) {
        if (point.delta < 0) active.delete(point.eventDayId);
        else active.add(point.eventDayId);
      }
    }

    const next = points[i]?.at;

    if (active.size && count > limit && next !== undefined && next > at)
      return {
        start: new Date(at),
        end: new Date(next),
        eventDayId: active.values().next().value!,
        taken: count - 1,
      };
  }

  return null;
}
