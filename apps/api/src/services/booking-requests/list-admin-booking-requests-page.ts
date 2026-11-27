import { z } from "@hono/zod-openapi";
import { createPage } from "@event-management/contracts/pagination";
import type { OrganizerBooking } from "@event-management/contracts/organizers";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { Status } from "../../controllers/booking-requests/schemas.js";
import { listAdminBookingRequestsPageData } from "../../data/booking-requests/list-admin-booking-requests-page.js";
import { encodePageCursor, parsePageCursor } from "../../utils/pagination.js";
import { bookingRequestDtos } from "./booking-request-response.js";
import { withOrganizerDatabase } from "../../db/organizer-database.js";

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

async function listBookingPage(
  db: Kysely<DB>,
  input: {
    scope: string;
    cursor?: string;
  } & Omit<Parameters<typeof listAdminBookingRequestsPageData>[1], "position">,
) {
  const position = parsePageCursor(input.cursor, positionSchema, input.scope);
  const rows = await listAdminBookingRequestsPageData(db, {
    ...input,
    position,
  });

  return createPage(rows, input.limit, (row) =>
    encodePageCursor(input.scope, {
      submittedAt: row.cursor_submitted_at,
      id: row.id,
    }),
  );
}

export async function listAdminBookingRequestsPageService(
  db: Kysely<DB>,
  input: {
    status?: Status;
    preferredDate?: string;
    customerId?: string;
    organizerId?: string;
    cursor?: string;
    limit: number;
  },
) {
  const scope = JSON.stringify([
    "booking-requests",
    ...(input.organizerId ? [input.organizerId] : []),
    input.customerId ?? null,
    input.status ?? null,
    input.preferredDate ?? null,
  ]);
  const page = await listBookingPage(db, { ...input, scope });

  return {
    bookingRequests: await bookingRequestDtos(db, page.items),
    nextCursor: page.nextCursor,
  };
}

export async function listAccountBookingsService(
  db: Kysely<DB>,
  input: { customerId: string; limit: number; cursor?: string },
) {
  const scope = JSON.stringify(["account-bookings", input.customerId]);
  const { items, nextCursor } = await listBookingPage(db, {
    ...input,
    organizerOnly: true,
    scope,
  });
  const byOrganizer = new Map<string, typeof items>();

  for (const item of items) {
    if (!item.organizer_id) throw new Error("Account booking has no organizer");

    const rows = byOrganizer.get(item.organizer_id);

    if (rows) rows.push(item);
    else byOrganizer.set(item.organizer_id, [item]);
  }

  type Booking = Awaited<ReturnType<typeof bookingRequestDtos>>[number];
  const details = new Map<string, OrganizerBooking<Booking>>();

  // Each expansion can only resolve packages and events from this booking's organizer.
  for (const [organizerId, rows] of byOrganizer) {
    await withOrganizerDatabase(db, organizerId, async (scoped) => {
      const organizer = await scoped
        .selectFrom("organizers")
        .select(["slug", "name"])
        .where("id", "=", organizerId)
        .executeTakeFirstOrThrow();

      for (const booking of await bookingRequestDtos(scoped, rows)) {
        details.set(booking.id, {
          ...booking,
          organizer,
          href: `/${organizer.slug}/app/events?bookingRequest=${encodeURIComponent(booking.id)}`,
        });
      }
    });
  }

  return {
    bookingRequests: items.map(({ id }) => {
      const booking = details.get(id);

      if (!booking) throw new Error("Organizer booking was not hydrated");

      return booking;
    }),
    nextCursor,
  };
}
