import {
  customerBookingFiltersSchema,
  customerBookingOptionsSchema,
} from "@event-management/contracts/booking-requests";
import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { listAdminBookingRequestsPageService } from "../../services/booking-requests/list-admin-booking-requests-page.js";
import { paginationQuerySchema } from "../../utils/pagination.js";
import { bookingSchema, statusSchema } from "./schemas.js";
import { errors, json } from "./http.js";

const pageSchema = z.object({
  bookingRequests: z.array(bookingSchema),
  nextCursor: z.string().nullable(),
});

const responses = {
  200: {
    content: json(pageSchema),
    description: "Booking requests",
  },
  400: errors[400],
  401: errors[401],
  403: errors[403],
};

export const listMyBookingRequestsRoute = createRoute({
  method: "get",
  path: "/booking-requests/mine",
  tags: ["Booking requests"],
  request: {
    query: paginationQuerySchema.extend({
      ...customerBookingFiltersSchema.shape,
      includeFilterOptions: z.enum(["true", "false"]).optional(),
    }),
  },
  responses: {
    ...responses,
    200: {
      ...responses[200],
      content: json(
        pageSchema.extend({
          filterOptions: customerBookingOptionsSchema.optional(),
        }),
      ),
    },
  },
});

export const listMyBookingRequestsRouteHandler: AppRouteHandler<
  typeof listMyBookingRequestsRoute
> = async (c) => {
  const { cursor, limit, includeFilterOptions, ...filters } =
    c.req.valid("query");

  return c.json(
    await listAdminBookingRequestsPageService(c.get("db"), {
      cursor,
      limit,
      filters,
      includeFilterOptions: includeFilterOptions === "true",
      viewer: { customerId: c.get("session").user.id },
    }),
    200,
  );
};

const querySchema = paginationQuerySchema.extend({
  status: statusSchema.optional(),
  preferredDate: z.iso
    .date()
    .refine((value) => !value.startsWith("0000-"), "Invalid date")
    .optional(),
});

export const listAdminBookingRequestsRoute = createRoute({
  method: "get",
  path: "/admin/booking-requests",
  tags: ["Booking requests"],
  request: { query: querySchema },
  responses,
});

export const listAdminBookingRequestsRouteHandler: AppRouteHandler<
  typeof listAdminBookingRequestsRoute
> = async (c) =>
  c.json(
    await listAdminBookingRequestsPageService(c.get("db"), {
      ...c.req.valid("query"),
      viewer: { adminUserId: c.get("session").user.id },
    }),
    200,
  );
