import { z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { OrganizerVenueConflict } from "../../services/venue-reservations/booking-slots.js";
import { json } from "../booking-requests/http.js";

/** For organizer routes only. Customer routes must never return the count. */
export const organizerConflictResponse = {
  description: "Conflict, including the affected time and count when full",
  content: json(
    z.object({
      error: z.string(),
      venueConflict: z
        .object({
          venueId: z.uuid(),
          eventDayId: z.uuid(),
          startsAt: z.iso.datetime(),
          endsAt: z.iso.datetime(),
          taken: z.int().nonnegative(),
          requested: z.int().positive(),
          limit: z.int().positive(),
        })
        .optional(),
    }),
  ),
};

export const organizerError = <S extends ContentfulStatusCode>(
  c: Context,
  message: string,
  status: S,
  venueConflict?: OrganizerVenueConflict,
) =>
  c.json({ error: message, ...(venueConflict && { venueConflict }) }, status);
