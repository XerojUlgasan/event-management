import { createRoute } from "@hono/zod-openapi";
import { organizerCatalogSchema } from "@event-management/contracts/organizer-catalog";
import { findBookingRequestData } from "../../data/booking-requests/find-booking-request.js";
import { listOrganizerCatalog } from "../../services/venues/organizer-catalog.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { errors, json } from "./http.js";
import { idParams } from "./schemas.js";

export const getPlanningCatalogRoute = createRoute({
  method: "get",
  path: "/booking-requests/{id}/planning-catalog",
  tags: ["Booking requests"],
  request: { params: idParams },
  responses: {
    200: {
      content: json(organizerCatalogSchema),
      description: "Published planning catalog",
    },
    400: errors[400],
    401: errors[401],
    403: errors[403],
    404: errors[404],
  },
});

export const getPlanningCatalogRouteHandler: AppRouteHandler<
  typeof getPlanningCatalogRoute
> = async (c) => {
  const db = c.get("db");
  const booking = await findBookingRequestData(
    db,
    c.req.valid("param").id,
    c.get("session").user.id,
  );

  if (!booking) return jsonError(c, "Booking request not found", 404);

  const organizer = await db
    .selectFrom("organizers")
    .select(["id", "slug", "name"])
    .where("id", "=", booking.organizer_id)
    .executeTakeFirst();

  if (!organizer) return jsonError(c, "Catalog not found", 404);

  const items = await listOrganizerCatalog(db, organizer.id, true);

  return c.json({ organizer, items }, 200);
};
