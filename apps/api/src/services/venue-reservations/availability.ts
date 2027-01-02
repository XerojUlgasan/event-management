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
  /** Slots other reservations occupy at the busiest moment of the conflict. */
  taken: number;
  /** Slots this request needs at that same moment. */
  requested: number;
};

/**
 * Check all proposed slots together. A hold remains occupied until explicitly
 * released, even after its deadline, because its provider outcome may be unknown.
 *
 * Lock order for every transaction that uses venue time: booking, its days, its
 * change request, quotation and payment, then catalog packages, services and
 * venues. This function takes the venue locks, in ascending UUID order. After it,
 * touch only rows of the same booking, and never call a provider.
 */
export async function findVenueConflict(
  trx: Transaction<DB>,
  organizerId: string,
  proposed: readonly ProposedVenueSlot[],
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

    // Match each interval separately: days months apart must not load the
    // reservations between them.
    const query = trx
      .selectFrom("venue_reservations")
      .select(["occupied_start", "occupied_end"])
      .where("organizer_id", "=", organizerId)
      .where("venue_id", "=", venue.id)
      .where("state", "in", ["held", "secured"])
      .where((eb) =>
        eb.or(
          candidates.map(
            ({ start, end }) =>
              sql<boolean>`tstzrange(occupied_start, occupied_end, '[)') && tstzrange(${start}, ${end}, '[)')`,
          ),
        ),
      );

    const occupied = (await query.execute()).map((row) => ({
      start: row.occupied_start,
      end: row.occupied_end,
    }));

    const conflict = peakConflict(occupied, candidates, limit);

    if (conflict) return { ...conflict, venueId: venue.id, limit };
  }

  return null;
}

/**
 * Find the first continuous time over the limit that involves a proposed slot.
 * Ends sort before starts at the same instant: all intervals are [start, end).
 */
export function peakConflict(
  occupied: readonly OccupiedInterval[],
  proposed: readonly ProposedVenueSlot[],
  limit: number,
): Omit<VenueConflict, "venueId" | "limit"> | null {
  const points = [
    ...occupied.map((slot) => ({ ...slot, eventDayId: null })),
    ...proposed,
  ]
    .flatMap(({ start, end, eventDayId }) => [
      { at: +start, delta: 1, eventDayId },
      { at: +end, delta: -1, eventDayId },
    ])
    .sort((a, b) => a.at - b.at || a.delta - b.delta);

  const active = new Set<string>();
  let taken = 0;
  let conflict: ReturnType<typeof peakConflict> = null;

  for (let i = 0; i < points.length;) {
    const at = points[i]!.at;

    for (; points[i]?.at === at; i++) {
      const { delta, eventDayId } = points[i]!;

      if (!eventDayId) taken += delta;
      else if (delta < 0) active.delete(eventDayId);
      else active.add(eventDayId);
    }

    const full = active.size > 0 && taken + active.size > limit;

    if (conflict && (!full || !active.has(conflict.eventDayId)))
      return conflict;

    if (!full) continue;

    conflict ??= {
      start: new Date(at),
      end: new Date(at),
      eventDayId: active.values().next().value!,
      taken: 0,
      requested: 0,
    };
    conflict.end = new Date(points[i]!.at);

    if (taken + active.size > conflict.taken + conflict.requested) {
      conflict.taken = taken;
      conflict.requested = active.size;
    }
  }

  return conflict;
}
