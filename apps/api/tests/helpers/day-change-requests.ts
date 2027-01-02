import { serve } from "@hono/node-server";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before } from "node:test";
import { sql } from "kysely";
import type { DayChangeRequest } from "@event-management/contracts/booking-requests";
import {
  insertPackageFixture,
  insertVenueFixture,
  insertServiceFixture,
  insertDayPackageFixture,
  insertDayVenueFixture,
  insertDayServiceFixture,
} from "./catalog-versions.js";
import { activateOrganizerSubscription } from "./activate-organizer-subscription.js";
import { createApiTestContext, createTestSession } from "./api-test-context.js";

let context: Awaited<ReturnType<typeof createApiTestContext>>;
export let db: typeof import("../../src/db/client.js").db;
export let pool: Awaited<ReturnType<typeof createApiTestContext>>["pool"];
let server: ReturnType<typeof serve>;
export let edge: typeof import("../../src/edge/server.js").app;
export let origin: string;

before(async () => {
  context = await createApiTestContext();
  ({ db, pool } = context);
  const { app } = await import("../../src/app.js");
  ({ app: edge } = await import("../../src/edge/server.js"));

  const address = await new Promise<AddressInfo>((resolve, reject) => {
    server = serve(
      { fetch: app.fetch, hostname: "127.0.0.1", port: 0 },
      resolve,
    );
    server.once("error", reject);
  });

  origin = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );

  await context?.cleanup();
});

export const mine = "/booking-requests/mine/change-requests";

export const cancel = { kind: "cancel", proposedDate: null };

export const approve = { decision: "approve" as const };

export const decline = {
  decision: "decline",
  declineReason: "  Unavailable  ",
};

export const confirmMove = { ...approve, availabilityConfirmed: true };

export async function call(
  path: string,
  cookie?: string,
  data?: unknown,
  useEdge = false,
) {
  const init = {
    method: data === undefined ? "GET" : "POST",
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(10_000),
  };

  return useEdge
    ? edge.request(`/v1${path}`, init)
    : fetch(`${origin}/v1${path}`, init);
}

export async function json<T>(
  response: Response,
  expected: number,
): Promise<T> {
  assert.equal(response.status, expected, await response.clone().text());
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);

  return response.json();
}

export const request = (response: Response, status: number) =>
  json<{ request: DayChangeRequest }>(response, status).then(
    (body) => body.request,
  );

export const list = (response: Response) =>
  json<{ requests: DayChangeRequest[] }>(response, 200).then(
    (body) => body.requests,
  );

export async function account(role: "admin" | "customer" = "customer") {
  return createTestSession(db, role);
}

export async function organizer() {
  const slug = randomUUID();
  const { id } = await db
    .insertInto("organizers")
    .values({
      slug,
      name: "Change request test organizer",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await activateOrganizerSubscription(pool, id);
  const manager = await account("admin");
  await db
    .insertInto("organizer_memberships")
    .values({ organizer_id: id, user_id: manager.id, role: "admin" })
    .execute();

  return {
    id,
    queue: `/organizers/${slug}/change-requests`,
    manager: manager.cookie,
  };
}

export async function fixture(
  start = "2027-03-14T04:30:00Z",
  end = "2027-03-14T08:30:00Z",
  date = "2027-03-13",
  otherStatus: "requested" | "scheduled" | "postponed" = "scheduled",
) {
  const owner = await account();
  const tenant = await organizer();
  const booking = await db
    .insertInto("booking_requests")
    .values({
      organizer_id: tenant.id,
      customer_id: owner.id,
      contact_name: "Test customer",
      phone_number: "09170000000",
      event_type: "Wedding",
      time_zone: "America/New_York",
      submitted_at: new Date(),
      status: "accepted",
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const day = await db
    .insertInto("event_days")
    .values({
      booking_request_id: booking.id,
      status: "scheduled",
      event_date: date,
      starts_at: start,
      ends_at: end,
      guest_count: 25,
      setup: "Reception",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const other = await db
    .insertInto("event_days")
    .values({
      booking_request_id: booking.id,
      status: otherStatus,
      event_date: "2027-03-11",
      starts_at: "2027-03-11T17:00:00Z",
      ends_at: "2027-03-11T18:00:00Z",
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const pkg = await insertPackageFixture(db, {
    organizer_id: tenant.id,
    slug: randomUUID(),
    name: "Package",
    price: 1000,
    max_guests: 50,
    addons: JSON.stringify([
      { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 100000 },
    ]),
  });
  const venue = await insertVenueFixture(db, {
    organizer_id: tenant.id,
    slug: randomUUID(),
    name: "Venue",
    included_minutes: 300,
  });
  const service = await insertServiceFixture(db, {
    organizer_id: tenant.id,
    slug: randomUUID(),
    name: "Service",
    description: "Service",
  });

  await insertDayPackageFixture(db, {
    event_day_id: day.id,
    package_id: pkg.id,
    added_by: "customer",
    notes: "Package note",
    addon_quantities: JSON.stringify([{ addonId: "hour", quantity: 2 }]),
  });
  await insertDayVenueFixture(db, {
    event_day_id: day.id,
    venue_id: venue.id,
    added_by: "organizer",
    notes: "Venue note",
    excess_minutes: 120,
  });
  await insertDayServiceFixture(db, {
    event_day_id: day.id,
    service_id: service.id,
    added_by: "organizer",
    requested_hours: 3,
    requested_pax: 12,
    notes: "Service note",
  });

  return {
    ...tenant,
    booking: booking.id,
    customer: owner.cookie,
    customerId: owner.id,
    day: day.id,
    other: other.id,
    submit: `/booking-requests/${booking.id}/days/${day.id}/change-requests`,
    decision: (id: string) => `${tenant.queue}/${id}/decision`,
  };
}

export function persistedDay(id: string) {
  return db
    .selectFrom("event_days")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
}

/** Saved notifications for a booking, each with its email record and send job. */
export async function notified(bookingId: string) {
  const { rows } = await pool.query<{
    type: string;
    payload: Record<string, unknown>;
  }>(
    `select n.type, n.payload from notifications n
      join notification_emails e on e.notification_id = n.id
      join background_jobs j on j.type = 'send_notification_email'
        and j.dedupe_key = n.id::text and j.organizer_id = n.organizer_id
      where n.payload->>'bookingRequestId' = $1
      order by n.created_at`,
    [bookingId],
  );

  return rows.map(({ type, payload: { bookingRequestId: _id, ...rest } }) => ({
    type,
    ...rest,
  }));
}

export async function persistedBooking(bookingId: string) {
  return {
    booking: await db
      .selectFrom("booking_requests")
      .selectAll()
      .where("id", "=", bookingId)
      .executeTakeFirstOrThrow(),
    days: await db
      .selectFrom("event_days")
      .selectAll()
      .where("booking_request_id", "=", bookingId)
      .orderBy("id")
      .execute(),
    requests: await db
      .selectFrom("event_day_change_requests")
      .selectAll()
      .where("booking_request_id", "=", bookingId)
      .orderBy("id")
      .execute(),
    history: await db
      .selectFrom("booking_request_status_history")
      .selectAll()
      .where("booking_request_id", "=", bookingId)
      .execute(),
    notices: await notified(bookingId),
  };
}

/** Queues two calls on the booking lock so that they commit in call order. */
export async function selections(bookingId: string) {
  const result = await sql`
    SELECT d.id, v.venue_id, v.added_by AS venue_added_by, v.notes AS venue_notes, p.package_id, p.added_by AS package_added_by,
           p.notes AS package_notes, p.addon_quantities, v.excess_minutes, s.service_id, s.added_by AS service_added_by, s.requested_hours::int, s.requested_pax, s.notes AS service_notes
    FROM event_days d
    JOIN event_days_venue v ON v.event_day_id = d.id
    JOIN event_days_package p ON p.event_day_id = d.id
    JOIN event_days_services s ON s.event_day_id = d.id
    WHERE d.booking_request_id = ${bookingId}
  `.execute(db);

  return result.rows as { id: string }[];
}

export async function editInput(bookingId: string, dayId: string) {
  const { listBookingEventDaysData } =
    await import("../../src/data/booking-requests/list-booking-event-days.js");

  const day = (await listBookingEventDaysData(db, [bookingId]))
    .get(bookingId)!
    .find((item) => item.id === dayId)!;

  return {
    kind: "edit_day" as const,
    expectedUpdatedAt: day.updatedAt,
    payload: {
      day: {
        date: day.date,
        startsAt: day.startsAt,
        endsAt: day.endsAt,
        guestCount: day.guestCount,
        setup: day.setup,
        notes: null,
        venueId: day.venueId,
        venueKind: day.venueId
          ? day.venueIsSeparate
            ? ("separate" as const)
            : ("included" as const)
          : ("none" as const),
        ...(day.venueId && day.venueIncludedMinutes !== null
          ? {
              venueMinutes: day.venueIncludedMinutes + day.venueExcessMinutes,
            }
          : {}),
        packageId: day.packageId,
        packageAddons: day.packageAddons.map(({ id, quantity }) => ({
          addonId: id,
          quantity,
        })),
        services: day.services.map((service) => ({
          serviceId: service.serviceId,
          ...(service.requestedHours !== null
            ? { requestedHours: service.requestedHours }
            : {}),
          ...(service.requestedPax != null
            ? { requestedPax: service.requestedPax }
            : {}),

          addonQuantities: service.addonQuantities ?? [],
        })),
      },
    },
  };
}

export async function readDay(bookingId: string, dayId: string) {
  const { listBookingEventDaysData } =
    await import("../../src/data/booking-requests/list-booking-event-days.js");

  return (await listBookingEventDaysData(db, [bookingId]))
    .get(bookingId)!
    .find((day) => day.id === dayId)!;
}
