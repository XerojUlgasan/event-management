import { z } from "zod";

/**
 * The time a full venue cannot take another event. For organizers only:
 * customers must never see the count or learn that another booking exists.
 */
export const venueConflictSchema = z.object({
  venueId: z.uuid(),
  eventDayId: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  taken: z.int().nonnegative(),
  requested: z.int().positive(),
  limit: z.int().positive(),
});

export type VenueConflict = z.infer<typeof venueConflictSchema>;
