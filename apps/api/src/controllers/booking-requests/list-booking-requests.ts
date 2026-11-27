import { createRoute, z } from "@hono/zod-openapi";
import { organizerSchema } from "@event-management/contracts/organizers";
import type { AppRouteHandler } from "../../types/hono.js";
import {
  listAccountBookingsService,
  listAdminBookingRequestsPageService,
} from "../../services/booking-requests/list-admin-booking-requests-page.js";
import { paginationQuerySchema } from "../../utils/pagination.js";
import { bookingSchema, statusSchema } from "./schemas.js";
import { errors, json } from "./http.js";

const responses = {
  200: {
    content: json(
      z.object({
        bookingRequests: z.array(bookingSchema),
        nextCursor: z.string().nullable(),
      }),
    ),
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
  request: { query: paginationQuerySchema },
  responses,
});

export const listMyBookingRequestsRouteHandler: AppRouteHandler<
  typeof listMyBookingRequestsRoute
> = async (c) =>
  c.json(
    await listAdminBookingRequestsPageService(c.get("db"), {
      ...c.req.valid("query"),
      customerId: c.get("session").user.id,
      organizerId: c.get("organizer")?.id,
    }),
    200,
  );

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
      organizerId: c.get("organizer")?.id,
    }),
    200,
  );

export const listAccountBookingsRoute = createRoute({
  method: "get",
  path: "/account/bookings",
  tags: ["Booking requests"],
  request: { query: paginationQuerySchema },
  responses: {
    200: {
      content: json(
        z.object({
          bookingRequests: z.array(
            bookingSchema.extend({
              organizer: organizerSchema,
              href: z.string(),
            }),
          ),
          nextCursor: z.string().nullable(),
        }),
      ),
      description: "Current account's submitted bookings across organizers",
    },
    400: errors[400],
    401: errors[401],
  },
});

export const listAccountBookingsRouteHandler: AppRouteHandler<
  typeof listAccountBookingsRoute
> = async (c) =>
  c.json(
    await listAccountBookingsService(c.get("db"), {
      ...c.req.valid("query"),
      customerId: c.get("session").user.id,
    }),
    200,
  );
