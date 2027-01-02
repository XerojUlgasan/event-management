import {
  insertPackageFixture,
  insertServiceFixture,
} from "./catalog-versions.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before } from "node:test";
import {
  inquiryWorkflowSchema,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { type BookingEventDay } from "@event-management/contracts/booking-requests";
import {
  bookingQuotationSchema,
  quotationPreparationSchema,
} from "@event-management/contracts/quotations";

import { Pool } from "pg";
import { hashSessionToken } from "../../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./set-test-config.js";
import { activateOrganizerSubscription } from "./activate-organizer-subscription.js";

const database = `em_organizers_test_${randomUUID().replaceAll("-", "")}`;

export const alphaId = "00000000-0000-4000-8000-000000000001";

export const betaId = randomUUID();

export const realtimeTestKey = randomUUID();

let maintenance: Pool;
export let pool: Pool;
export let app: typeof import("../../src/app.js").app;
export let db: typeof import("../../src/db/client.js").db;
export let buyer: string;
export let stranger: string;
export let catalogCustomer: string;
export let alphaAdmin: string;
export let betaAdmin: string;
export let systemAdmin: string;
export let memberSystemAdmin: string;
export let platformAdmin: string;
export let alphaPackageId: string;
export let betaPackageId: string;
export let archivedPackageId: string;
export let alphaServiceId: string;

export async function session(
  name: string,
  role = "customer",
  membership?: { id: string; role: string },
) {
  const token = randomUUID();
  const {
    rows: [user],
  } = await pool.query(
    "insert into users (email, display_name, role, password_hash) values ($1, $2, $3, 'unused') returning id",
    [`${name}@example.test`, name, role],
  );
  await pool.query(
    "insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')",
    [user.id, hashSessionToken(token)],
  );

  if (membership)
    await pool.query(
      `insert into organizer_memberships (organizer_id, user_id, role, activated_at)
       values ($1, $2, $3::organizer_membership_role, case when $3::organizer_membership_role = 'owner' then now() end)`,
      [membership.id, user.id, membership.role],
    );

  return `em_session=${token}`;
}

let extraFixture: (() => Promise<void>) | undefined;

export function registerInquiryFixture(fixture: () => Promise<void>) {
  extraFixture = fixture;
}

before(async () => {
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
    "Tests require local PostgreSQL",
  );
  maintenance = new Pool({ connectionString: testDatabaseUrl("postgres") });
  await maintenance.query(`CREATE DATABASE "${database}"`);
  pool = new Pool({ connectionString: testDatabaseUrl(database) });

  const migrations = new URL("../../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(migrations, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === "20261205010100_realtime_dual_account_access") {
      // Local PostgreSQL lacks the Supabase policy that these migrations replace.
      await pool.query(`
        create schema if not exists clemora_realtime_access;
        do $fixture$
        begin
          if to_regprocedure('clemora_realtime_access.can_receive_conversation(text)') is null then
            create function clemora_realtime_access.can_receive_conversation(requested_topic text)
              returns boolean language sql as 'select false';
          end if;
        end;
        $fixture$;
      `);
    }

    await pool.query(
      await readFile(
        new URL(`${entry.name}/migration.sql`, migrations),
        "utf8",
      ),
    );
  }

  setTestConfig({
    SUPABASE_DB_URL: testDatabaseUrl(database),
    SUP_JWT_KEY: realtimeTestKey,
  });
  ({ app } = await import("../../src/app.js"));
  ({ db } = await import("../../src/db/client.js"));

  await pool.query(
    "insert into organizers (id, slug, name, published_at) values ($1, 'alpha', 'Alpha Events', now()), ($2, 'beta', 'Beta Events', now())",
    [alphaId, betaId],
  );
  await activateOrganizerSubscription(pool, alphaId);
  await activateOrganizerSubscription(pool, betaId);
  await pool.query(
    "insert into business_information (organizer_id, information) values ($1, $2::jsonb)",
    [
      alphaId,
      JSON.stringify({
        about: { description: "Alpha public profile" },
        location: { city: "Davao" },
      }),
    ],
  );

  const alphaPackage = await insertPackageFixture(db, {
    organizer_id: alphaId,
    name: "Garden Wedding",
    slug: "celebration",
    max_guests: 50,
    price: 10000,
  }).then((row) => ({ rows: [row] }));

  alphaPackageId = alphaPackage.rows[0].id;

  const otherPackages = await Promise.all([
    insertPackageFixture(db, {
      organizer_id: alphaId,
      name: "Archived",
      slug: "archived",
      max_guests: 50,
      price: 10000,
      published_at: new Date(),
      archived_at: new Date(),
    }),
    insertPackageFixture(db, {
      organizer_id: betaId,
      name: "Garden Wedding",
      slug: "celebration",
      max_guests: 80,
      price: 20000,
      published_at: new Date(),
      archived_at: null,
    }),
    insertPackageFixture(db, {
      organizer_id: betaId,
      name: "Beta Exclusive",
      slug: "beta-exclusive",
      max_guests: 80,
      price: 20000,
      published_at: new Date(),
      archived_at: null,
    }),
  ]).then((rows) => ({ rows }));

  archivedPackageId = otherPackages.rows.find(
    ({ slug }) => slug === "archived",
  )!.id;
  betaPackageId = otherPackages.rows.find(
    ({ slug }) => slug === "celebration",
  )!.id;

  const alphaService = await insertServiceFixture(db, {
    organizer_id: alphaId,
    name: "Alpha Florals",
    slug: "florals",
    description: "Fresh flowers",
    base_price_minor: 100000,
  }).then((row) => ({ rows: [row] }));

  alphaServiceId = alphaService.rows[0].id;
  const cover = await pool.query(
    "insert into media_assets (organizer_id, kind, source, url) values ($1, 'image', 'sample', '/images/wedding.jpg') returning id",
    [betaId],
  );
  await pool.query(
    `insert into showcase_records (organizer_id, slug, title, description, cover_media_id, published_at)
     values ($1, 'garden', 'Garden Wedding', 'A completed event', $2, now()),
       ($1, 'draft-showcase', 'Draft Showcase', 'Hidden', $2, null)`,
    [betaId, cover.rows[0].id],
  );

  buyer = await session("Buyer", "customer", { id: alphaId, role: "customer" });
  stranger = await session("Stranger");
  catalogCustomer = await session("Catalog-customer");
  alphaAdmin = await session("Alpha-admin", "admin", {
    id: alphaId,
    role: "owner",
  });
  betaAdmin = await session("Beta-admin", "admin", {
    id: betaId,
    role: "admin",
  });
  systemAdmin = await session("System-admin", "admin");
  platformAdmin = await session("Platform-admin", "super_admin");
  memberSystemAdmin = await session("Alpha-system-admin", "admin", {
    id: alphaId,
    role: "admin",
  });
  await extraFixture?.();
});

after(async () => {
  await db?.destroy();
  await pool?.end();

  if (maintenance) {
    await maintenance.query(`DROP DATABASE IF EXISTS "${database}"`);
    await maintenance.end();
  }
});

export function request(
  path: string,
  cookie?: string,
  body?: unknown,
  method = body ? "POST" : "GET",
) {
  const headers = new Headers();

  if (cookie) headers.set("cookie", cookie);

  if (body) headers.set("content-type", "application/json");

  return app.request(`/v1${path}`, {
    headers,
    method,
    body: body ? JSON.stringify(body) : undefined,
  });
}

export const submission = () => ({
  submissionKey: randomUUID(),
  eventType: "Anniversary",
  contactName: "Test Buyer",
  phoneNumber: "09171234567",
  timeZone: "Asia/Manila",
  requestedDays: [{ date: "2099-07-08", guestCount: 55 }],
  budget: "15000 PHP",
  notes: "Garden setup",
});

export function desk(
  path: string,
  data?: unknown,
  organizerId = alphaId,
  cookie = alphaAdmin,
) {
  return app.request("/v1/organizer-operations" + path, {
    method: data === undefined ? "GET" : "POST",
    headers: {
      cookie,
      "X-Organizer-Id": organizerId,
      "Content-Type": "application/json",
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
}

export async function expectDeskResponse(
  response: Response | Promise<Response>,
  status = 200,
) {
  const result = await response;
  assert.equal(result.status, status, await result.clone().text());

  return status === 204 ? undefined : result.json();
}

type InquiryCall = (
  suffix: string,
  status: number,
  body?: unknown,
) => ReturnType<typeof expectDeskResponse>;

export async function currentQuoteInput(
  call: InquiryCall,
  eventDayId: string,
  revisionReason: string | null = null,
) {
  const { preparation: raw } = await call(
    `/quotations/prepare?eventDayId=${eventDayId}`,
    200,
  );
  const basis = quotationPreparationSchema.parse(raw);

  return {
    eventDayId,
    expectedDayUpdatedAt: basis.expectedDayUpdatedAt,
    expectedDraftRevision: basis.draft?.revision ?? null,
    expectedPricingRevision: basis.expectedPricingRevision,
    expectedScopeRevision: basis.expectedScopeRevision,
    currentOffer: basis.currentOffer,
    revisionReason,
    items: basis.items.map(({ item }) => item),
  };
}

export async function draftInquiryDay(
  call: InquiryCall,
  eventDayId: string,
  overrides: Record<string, unknown> = {},
  status = 200,
) {
  const input = {
    ...(await currentQuoteInput(call, eventDayId)),
    reviewed: true,
    ...overrides,
  };
  const result = await call("/quotations/draft", status, input);

  return { input, result };
}

export async function activeInquiryDayIds(inquiryId: string) {
  const { rows } = await pool.query<{ id: string }>(
    "select id from event_days where booking_request_id = $1 and status in ('requested', 'scheduled') order by id",
    [inquiryId],
  );

  return rows.map(({ id }) => id);
}

// Sends one booking quotation covering every active event day. Each day gets a
// reviewed draft first; per-day draft fields can be overridden through
// `drafts[eventDayId]` and expected pending review IDs through `pendingReviews`.
export async function sendInquiryQuotation(
  call: InquiryCall,
  inquiryId: string,
  options: {
    drafts?: Record<string, Record<string, unknown>>;
    pendingReviews?: Record<string, string[]>;
    expiryDays?: 1 | 3 | 7 | 14 | 21 | null;
    downPayment?: unknown;
    requestId?: string;
    status?: number;
  } = {},
) {
  const workflow = inquiryWorkflowSchema.parse(await call("/workflow", 200));

  for (const decision of workflow.dayDecisions) {
    if (decision.confirmedAt) continue;

    const day = workflow.days.find(({ id }) => id === decision.eventDayId)!;

    if (!day.startsAt || !day.endsAt)
      await changeDayWorkflow(call, {
        kind: "save_day",
        eventDayId: day.id,
        day: {
          ...eventDayPlan(day),
          startsAt: `${day.date}T02:00:00Z`,
          endsAt: `${day.date}T05:00:00Z`,
        },
      });

    await changeDayWorkflow(call, { kind: "confirm_day", eventDayId: day.id });
  }

  const dayIds = await activeInquiryDayIds(inquiryId);
  const revisions = new Map<string, string>();

  for (const dayId of dayIds) {
    const { result } = await draftInquiryDay(
      call,
      dayId,
      options.drafts?.[dayId] ?? {},
    );
    revisions.set(
      dayId,
      (result as { draft: { revision: string } }).draft.revision,
    );
  }

  const days = [];

  for (const dayId of dayIds) {
    const comparison = await call(
      `/quotations/comparison?eventDayId=${dayId}`,
      200,
    );
    days.push({
      eventDayId: dayId,
      expectedDraftRevision: revisions.get(dayId),
      expectedPendingReviewIds:
        options.pendingReviews?.[dayId] ??
        (
          (comparison as { reviews?: { id: string; status: string }[] })
            ?.reviews ?? []
        )
          .filter((review) => review.status === "pending")
          .map((review) => review.id),
    });
  }

  const result = await call("/quotations/send", options.status ?? 200, {
    requestId: options.requestId ?? randomUUID(),
    days,
    expiryDays: options.expiryDays ?? null,
    downPayment: options.downPayment ?? null,
  });

  return bookingQuotationSchema.parse(
    (result as { quotation: unknown }).quotation,
  );
}

export async function changeDayWorkflow(
  call: InquiryCall,
  action: InquiryWorkflowAction,
  status = 200,
) {
  const workflow = inquiryWorkflowSchema.parse(await call("/workflow", 200));

  return call("/workflow", status, {
    requestId: randomUUID(),
    expectedRevision: workflow.revision,
    expectedBookingRevision: workflow.bookingRevision,
    action,
  });
}

export function eventDayPlan(day: BookingEventDay) {
  return {
    date: day.date,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    guestCount: day.guestCount,
    setup: day.setup,
    notes: day.notes,
    packageId: day.packageId,
    venueId: day.venueId,
    services: day.services.map(({ serviceId, requestedHours, notes }) => ({
      serviceId,
      ...(requestedHours !== null && { requestedHours }),
      ...(notes !== null && { notes }),
    })),
  };
}

export const inquiryCaller =
  (id: string, organizerId: string, actor: string): InquiryCall =>
  (suffix, status, body) =>
    expectDeskResponse(
      desk(`/inquiries/${id}${suffix}`, body, organizerId, actor),
      status,
    );
