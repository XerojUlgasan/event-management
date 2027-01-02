import { venueConflictSchema } from "@event-management/contracts/venue-conflict";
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
      venueConflict: venueConflictSchema.optional(),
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
