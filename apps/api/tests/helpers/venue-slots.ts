import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before } from "node:test";
import {
  eventDayPlanSchema,
  inquiryWorkflowSchema,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import type { z } from "zod";
import { activateOrganizerSubscription } from "./activate-organizer-subscription.js";
import { createApiTestContext, createTestSession } from "./api-test-context.js";
import {
  insertDayVenueFixture,
  insertVenueFixture,
} from "./catalog-versions.js";
import { setTestConfig } from "./set-test-config.js";
import { recordSubmissionAudit } from "./submitted-inquiry.js";
import { testOrganizerId } from "./test-organizer.js";

let context: Awaited<ReturnType<typeof createApiTestContext>>;
let app: typeof import("../../src/app.js").app;
export let db: typeof import("../../src/db/client.js").db;
export let pool: Awaited<ReturnType<typeof createApiTestContext>>["pool"];
export let admin: string;
export let customer: string;
let customerId: string;
let foreignAdmin: string | undefined;

const foreignSlug = `foreign-${randomUUID()}`;

const callbackToken = "test-venue-slot-callback";
const realFetch = globalThis.fetch;

/** Registers the shared database, app, accounts and simulated Xendit. */
export function useVenueSlots() {
  before(async () => {
    setTestConfig({
      VENUE_SLOT_RULES_ENABLED: "true",
      XENDIT_SECRET_KEY: "test-secret",
      XENDIT_WEBHOOK_SECRET: callbackToken,
      WEB_ORIGIN: "https://salikha.example.test",
    });
    context = await createApiTestContext({ organizer: true });
    ({ db, pool } = context);
    ({ app } = await import("../../src/app.js"));
    admin = (await createTestSession(db, "admin", testOrganizerId)).cookie;
    ({ id: customerId, cookie: customer } = await createTestSession(
      db,
      "customer",
    ));
    globalThis.fetch = xendit.fetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await context?.cleanup();
  });
}

/** An admin of another organizer. Single-store admin routes refuse to run after this. */
export async function createForeignAdmin() {
  const { id } = await db
    .insertInto("organizers")
    .values({
      slug: foreignSlug,
      name: "Foreign organizer",
      published_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await activateOrganizerSubscription(pool, id);
  foreignAdmin = (await createTestSession(db, "customer", id)).cookie;

  return foreignAdmin;
}

export async function withRulesOff(run: () => Promise<void>) {
  setTestConfig({ VENUE_SLOT_RULES_ENABLED: "false" });

  try {
    await run();
  } finally {
    setTestConfig({ VENUE_SLOT_RULES_ENABLED: "true" });
  }
}

export async function call(
  path: string,
  {
    method,
    body,
    as = admin,
    status = 200,
  }: { method?: string; body?: unknown; as?: string; status?: number } = {},
): Promise<any> {
  const response = await app.request(`/v1${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      Cookie: as,
      "x-organizer-slug": as === foreignAdmin ? foreignSlug : "test-organizer",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert.equal(
    response.status,
    status,
    `${path}: ${await response.clone().text()}`,
  );

  return response.json();
}

export const limitPath = (venueId: string) =>
  `/admin/venues/${venueId}/event-limit`;

export async function setLimit(venueId: string, limit: number | null) {
  await pool.query("UPDATE venues SET max_simultaneous_events=$2 WHERE id=$1", [
    venueId,
    limit,
  ]);
}

export async function hall(
  limit: number | null = 1,
  buffers: { setup?: number | null; cleanup?: number | null } = {},
) {
  const row = await insertVenueFixture(db, {
    organizer_id: testOrganizerId,
    slug: randomUUID(),
    name: "Hall",
    fixed_price_pesos: 5000,
    included_minutes: 480,
    setup_minutes: buffers.setup,
    cleanup_minutes: buffers.cleanup,
    published_at: new Date(),
  });
  await setLimit(row.id, limit);

  return row.id as string;
}

export type Day = { venue: string | null; start: string; end: string };

export const at = (venue: string | null, day: string, from = 8, to = 10) => ({
  venue,
  start: `${day}T${String(from).padStart(2, "0")}:00:00.000Z`,
  end: `${day}T${String(to).padStart(2, "0")}:00:00.000Z`,
});

/** Only manually entered bookings are open to the older admin endpoints. */
export type Source = "manual" | "storefront";

export async function booking(
  days: Day[],
  timeZone = "UTC",
  source: Source = "storefront",
) {
  const { id } = await db
    .insertInto("booking_requests")
    .values({
      organizer_id: testOrganizerId,
      customer_id: customerId,
      contact_name: "Customer",
      phone_number: "09123456789",
      event_type: "Wedding",
      time_zone: timeZone,
      submitted_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const ids: string[] = [];

  for (const { venue, start, end } of days) {
    const day = await db
      .insertInto("event_days")
      .values({
        booking_request_id: id,
        event_date: new Date(start).toLocaleDateString("en-CA", { timeZone }),
        starts_at: start,
        ends_at: end,
        venue_kind: venue ? "separate" : "none",
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    if (venue)
      await insertDayVenueFixture(db, {
        event_day_id: day.id,
        venue_id: venue,
        added_by: "customer",
      });

    ids.push(day.id);
  }

  await db
    .insertInto("conversations")
    .values({
      organizer_id: testOrganizerId,
      booking_request_id: id,
      customer_id: customerId,
    })
    .execute();
  await recordSubmissionAudit(pool, id, source);

  return { id, days: ids };
}

const inquiry = (id: string) => `/organizer-operations/inquiries/${id}`;

export const workflow = async (id: string) =>
  inquiryWorkflowSchema.parse(await call(`${inquiry(id)}/workflow`));

export async function act(
  id: string,
  action: InquiryWorkflowAction,
  status = 200,
) {
  const { revision, bookingRevision } = await workflow(id);

  return call(`${inquiry(id)}/workflow`, {
    status,
    body: {
      requestId: randomUUID(),
      expectedRevision: revision,
      expectedBookingRevision: bookingRevision,
      action,
    },
  });
}

type Plan = z.input<typeof eventDayPlanSchema>;

/** The saved plan of a day with some fields replaced. */
export async function plan(
  bookingId: string,
  dayId: string,
  input: Partial<Day> & { guestCount?: number } = {},
) {
  const day = (await workflow(bookingId)).days.find(({ id }) => id === dayId)!;

  const venueId = input.venue === undefined ? day.venueId : input.venue;
  const startsAt = input.start ?? day.startsAt;

  return eventDayPlanSchema.parse({
    date: startsAt!.slice(0, 10),
    startsAt,
    endsAt: input.end ?? day.endsAt,
    guestCount: input.guestCount ?? day.guestCount,
    venueId,
    venueKind: venueId ? "separate" : "none",
    packageId: day.packageId,
    setup: day.setup,
    notes: day.notes,
    services: [],
  } satisfies Plan);
}

/** Sends one quotation for every open day and has the customer accept it. */
export async function acceptedQuote(
  bookingId: string,
  {
    deposit = 2_000,
    autoConfirm = Boolean(deposit),
    previousPaymentMinor,
    expiryDays,
  }: {
    deposit?: number;
    autoConfirm?: boolean;
    previousPaymentMinor?: number;
    expiryDays?: 1 | 3 | 7 | 14 | 21;
  } = {},
): Promise<string> {
  const state = await workflow(bookingId);
  const days = [];

  for (const day of state.days.filter(({ status }) =>
    ["requested", "scheduled"].includes(status),
  )) {
    if (
      day.status === "requested" &&
      !state.dayDecisions.find(({ eventDayId }) => eventDayId === day.id)
        ?.confirmedAt
    )
      await act(bookingId, { kind: "confirm_day", eventDayId: day.id });

    const { preparation: basis } = await call(
      `${inquiry(bookingId)}/quotations/prepare?eventDayId=${day.id}`,
    );

    const { draft } = await call(`${inquiry(bookingId)}/quotations/draft`, {
      body: {
        eventDayId: day.id,
        expectedScopeRevision: basis.expectedScopeRevision,
        expectedPricingRevision: basis.expectedPricingRevision,
        expectedDayUpdatedAt: basis.expectedDayUpdatedAt,
        currentOffer: basis.currentOffer,
        expectedDraftRevision: basis.draft?.revision ?? null,
        revisionReason: null,
        reviewed: true,
        items: basis.items.map(({ item }: { item: unknown }) => item),
      },
    });

    const comparison = await call(
      `${inquiry(bookingId)}/quotations/comparison?eventDayId=${day.id}`,
    );
    days.push({
      eventDayId: day.id,
      expectedDraftRevision: draft.revision,
      expectedPendingReviewIds: (comparison?.reviews ?? [])
        .filter(({ status }: { status: string }) => status === "pending")
        .map(({ id }: { id: string }) => id),
    });
  }

  const { quotation } = await call(`${inquiry(bookingId)}/quotations/send`, {
    body: {
      requestId: randomUUID(),
      days,
      expiryDays: expiryDays ?? (deposit ? 7 : null),
      downPayment: deposit ? { type: "fixed", value: deposit } : null,
      ...(autoConfirm && { autoConfirm }),
      ...(previousPaymentMinor && { previousPaymentMinor }),
    },
  });
  await call(`/quotations/${quotation.id}/response`, {
    as: customer,
    body: { action: "accepted", message: null },
  });

  return quotation.id;
}

export const confirm = (bookingId: string, quotationId: string, status = 200) =>
  call(`${inquiry(bookingId)}/confirmation`, { body: { quotationId }, status });

/** A booking confirmed without a deposit, so its venue time is secured. */
export async function confirmedBooking(days: Day[], source?: Source) {
  const made = await booking(days, "UTC", source);
  await confirm(made.id, await acceptedQuote(made.id, { deposit: 0 }));

  return made;
}

export const pay = (quotationId: string, status = 200) =>
  call(`/quotations/${quotationId}/payment`, {
    as: customer,
    body: {},
    status,
  });

/** A booking whose customer has an open, unpaid checkout. */
export async function checkoutBooking(days: Day[], source?: Source) {
  const made = await booking(days, "UTC", source);
  const quote = await acceptedQuote(made.id);
  const checkout = await pay(quote);

  return {
    ...made,
    quote,
    checkout,
    payment: (await payments(made.id))[0]!.id,
  };
}

/** A paid booking that still waits for the organizer's confirmation. */
export async function paidBooking(days: Day[]) {
  const made = await booking(days);
  await pay(await acceptedQuote(made.id, { autoConfirm: false }));
  await xendit.settle((await payments(made.id))[0]!.id, "completed");

  return made;
}

export const slots = async (bookingId: string) =>
  (
    await pool.query<{
      event_day_id: string;
      venue_id: string;
      state: string;
      starts: string;
      ends: string;
      release_reason: string | null;
    }>(
      `SELECT event_day_id, venue_id, state, release_reason,
         to_char(occupied_start AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI') starts,
         to_char(occupied_end AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI') ends
       FROM venue_reservations WHERE booking_request_id=$1
       ORDER BY created_at, occupied_start, event_day_id`,
      [bookingId],
    )
  ).rows;

export const states = async (bookingId: string) =>
  (await slots(bookingId)).map(({ state }) => state);

export const activeSlots = async (bookingId: string) =>
  (await slots(bookingId)).filter(({ state }) => state !== "released");

export const payments = async (bookingId: string) =>
  (
    await pool.query<{
      id: string;
      status: string;
      review_reason: string | null;
    }>(
      `SELECT id, status, review_reason FROM booking_payments
       WHERE booking_request_id=$1 ORDER BY created_at`,
      [bookingId],
    )
  ).rows;

/** Move a checkout past its deadline without waiting 30 minutes. */
export const lapse = (paymentId: string) =>
  pool.query(
    "UPDATE booking_payments SET checkout_expires_at=now() - interval '1 minute' WHERE id=$1",
    [paymentId],
  );

type Session = Record<string, unknown> & {
  payment_session_id: string;
  payment_id: string | null;
  reference_id: string;
  amount: number;
  status: string;
};

/** An in-memory Xendit. Tests change how it answers; nothing leaves the process. */
export const xendit = {
  sessions: new Map<string, Session>(),
  created: 0,
  /** What the next create calls do. */
  create: "ok" as "ok" | "lost" | "refused" | "longer",
  /** Session references whose lookup fails, or every lookup. */
  unreachable: new Set<string>(),

  session: (paymentId: string) =>
    [...xendit.sessions.values()].find(
      ({ reference_id }) => reference_id === paymentId,
    )!,

  fetch: async (input: unknown, init?: RequestInit) => {
    const url = String(input);

    if (!url.startsWith("https://api.xendit.co/"))
      return realFetch(input as string, init);

    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));

      if (xendit.create === "refused")
        return Response.json({ error_code: "API_VALIDATION" }, { status: 400 });

      xendit.created += 1;
      const session: Session = {
        payment_session_id: randomUUID(),
        payment_id: null,
        payment_request_id: randomUUID(),
        reference_id: body.reference_id,
        business_id: "venue-slot-test",
        amount: body.amount,
        currency: body.currency,
        session_type: "PAY",
        mode: "PAYMENT_LINK",
        status: "ACTIVE",
        expires_at: new Date(
          Date.parse(body.expires_at) +
            (xendit.create === "longer" ? 60_000 : 0),
        ).toISOString(),
        payment_link_url: `https://checkout.example.test/${randomUUID()}`,
      };
      xendit.sessions.set(session.payment_session_id, session);

      if (xendit.create === "lost") throw new TypeError("fetch failed");

      return Response.json(session);
    }

    const id = url.split("/").at(-1)!;

    const session =
      xendit.sessions.get(id) ??
      [...xendit.sessions.values()].find(({ payment_id }) => payment_id === id);

    if (!session) return Response.json({}, { status: 404 });

    if (xendit.unreachable.has(session.reference_id))
      throw new TypeError("fetch failed");

    if (url.includes("/v3/payments/"))
      return Response.json({
        payment_id: session.payment_id,
        payment_request_id: session.payment_request_id,
        reference_id: randomUUID(),
        business_id: session.business_id,
        type: "PAY",
        status: "SUCCEEDED",
        capture_method: "AUTOMATIC",
        currency: session.currency,
        request_amount: session.amount,
        captures: [
          {
            capture_id: randomUUID(),
            capture_amount: session.amount,
            capture_timestamp: new Date().toISOString(),
          },
        ],
      });

    return Response.json(session);
  },

  /** End a session at the provider without telling the app. */
  end(paymentId: string, status: "COMPLETED" | "EXPIRED" | "CANCELED") {
    const session = xendit.session(paymentId);
    session.status = status;
    session.payment_id = status === "COMPLETED" ? randomUUID() : null;

    return session;
  },

  async callback(
    paymentId: string,
    event: "completed" | "expired" | "canceled",
    status = 200,
  ) {
    const session = xendit.session(paymentId);
    const response = await app.request("/v1/webhooks/xendit", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-callback-token": callbackToken,
      },
      body: JSON.stringify({
        event: `payment_session.${event}`,
        business_id: session.business_id,
        data: { ...session, status: event.toUpperCase() },
        created: new Date().toISOString(),
      }),
    });
    assert.equal(response.status, status, await response.clone().text());
  },

  async settle(paymentId: string, event: "completed" | "expired" | "canceled") {
    xendit.end(
      paymentId,
      event.toUpperCase() as Parameters<typeof xendit.end>[1],
    );
    await xendit.callback(paymentId, event);
  },
};
