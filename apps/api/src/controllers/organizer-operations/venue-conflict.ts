import { z } from "@hono/zod-openapi";
import { json } from "../booking-requests/http.js";

export const organizerConflictResponse = {
  description: "Conflict, including the affected venue interval when full",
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
          limit: z.int().positive(),
        })
        .optional(),
    }),
  ),
};
