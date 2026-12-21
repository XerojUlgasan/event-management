import { authorizeManagedBooking } from "../../middleware/admin-organizer-access.js";
import { createRoute, z } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { packageHistorySnapshotSchema } from "../packages/schemas.js";
import { idParams } from "./schemas.js";
import { errors, json } from "./http.js";
import { paginationQuerySchema } from "../../utils/pagination.js";
import { getBookingPackageHistoryService } from "../../services/booking-requests/get-booking-package-history.js";
import { bookingPackageDayQuery } from "./get-booking-package.js";

export const getAdminBookingPackageHistoryRoute = createRoute({
  method: "get",
  path: "/admin/booking-requests/{id}/package-history",
  middleware: [authorizeManagedBooking] as const,
  tags: ["Booking requests"],
  request: {
    params: idParams,
    query: paginationQuerySchema.extend(bookingPackageDayQuery.shape),
  },
  responses: {
    200: {
      content: json(
        z.object({
          history: z.array(
            z.object({
              id: z.string().uuid(),
              actorId: z.string().uuid().nullable(),
              actorName: z.string().nullable(),
              action: z.string(),
              before: packageHistorySnapshotSchema.nullable(),
              after: packageHistorySnapshotSchema,
              createdAt: z.string(),
            }),
          ),
          nextCursor: z.string().nullable(),
        }),
      ),
      description: "Private package edit history",
    },
    400: errors[400],
    401: errors[401],
    403: errors[403],
    404: errors[404],
  },
});

export const getAdminBookingPackageHistoryRouteHandler: AppRouteHandler<
  typeof getAdminBookingPackageHistoryRoute
> = async (c) => {
  const history = await getBookingPackageHistoryService(
    c.get("db"),
    c.req.valid("param").id,
    c.req.valid("query"),
    c.get("organizer")?.id,
  );

  if (!history) return jsonError(c, "Booking request not found", 404);

  c.header("Cache-Control", "private, no-store");

  return c.json(history, 200);
};
