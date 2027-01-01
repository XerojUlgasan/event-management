import type { CustomerBookingFilters } from "@event-management/contracts/booking-requests";
import { z } from "@hono/zod-openapi";
import { createPage } from "@event-management/contracts/pagination";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { Status } from "../../controllers/booking-requests/schemas.js";
import {
  customerBookingOptions,
  listAdminBookingRequestsPageData,
} from "../../data/booking-requests/list-admin-booking-requests-page.js";
import { encodePageCursor, parsePageCursor } from "../../utils/pagination.js";
import {
  bookingRequestDtos,
  redactVenueDetails,
} from "./booking-request-response.js";

const positionSchema = z.object({
  submittedAt: z.iso
    .datetime()
    .refine(
      (value) =>
        !value.startsWith("0000-") &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(value),
    ),
  id: z.string().uuid(),
});

export async function listAdminBookingRequestsPageService(
  db: Kysely<DB>,
  input: {
    filters?: CustomerBookingFilters;
    includeFilterOptions?: boolean;
    status?: Status;
    preferredDate?: string;
    viewer:
      | { customerId: string }
      | { adminUserId: string }
      | { organizerId: string; storefrontOnly?: boolean };
    cursor?: string;
    limit: number;
  },
) {
  const customerId =
    "customerId" in input.viewer ? input.viewer.customerId : null;
  const { organizerId, packageId, serviceId, venueId } =
    (customerId && input.filters) || {};
  const scope = JSON.stringify([
    "booking-requests",
    input.viewer,
    input.status ?? null,
    input.preferredDate ?? null,
    ...(organizerId || packageId || serviceId || venueId
      ? [[organizerId, packageId, serviceId, venueId]]
      : []),
  ]);
  const position = parsePageCursor(input.cursor, positionSchema, scope);

  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const rows = await listAdminBookingRequestsPageData(trx, {
        ...input,
        position,
      });

      const page = createPage(rows, input.limit, (row) =>
        encodePageCursor(scope, {
          submittedAt: row.cursor_submitted_at,
          id: row.id,
        }),
      );

      return {
        bookingRequests: (
          await bookingRequestDtos(
            trx,
            page.items,
            !customerId &&
              !(
                "storefrontOnly" in input.viewer && input.viewer.storefrontOnly
              ),
          )
        ).map((booking) => ({
          ...booking,
          eventDays: booking.eventDays.map(redactVenueDetails),
        })),
        nextCursor: page.nextCursor,
        ...(customerId && input.includeFilterOptions
          ? { filterOptions: await customerBookingOptions(trx, customerId) }
          : {}),
      };
    });
}
