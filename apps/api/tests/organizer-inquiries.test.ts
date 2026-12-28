import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { organizerConversationInboxSchema } from "@event-management/contracts/inquiry-desk";
import {
  inquiryWorkflowSchema,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import {
  bookingEventDaySchema,
  type BookingEventDay,
} from "@event-management/contracts/booking-requests";
import {
  bookingQuotationSchema,
  quotationPreparationSchema,
} from "@event-management/contracts/quotations";
import { confirmationStateSchema } from "@event-management/contracts/inquiry-confirmation";
import { jwtVerify } from "jose";
import { sql } from "kysely";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { r2Fixture } from "./helpers/r2-fixture.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_organizers_test_${randomUUID().replaceAll("-", "")}`;

const alphaId = "00000000-0000-4000-8000-000000000001";

const betaId = randomUUID();

const realtimeTestKey = randomUUID();

let maintenance: Pool;
let pool: Pool;
let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let buyer: string;
let stranger: string;
let catalogCustomer: string;
let alphaAdmin: string;
let betaAdmin: string;
let systemAdmin: string;
let memberSystemAdmin: string;
let platformAdmin: string;
let alphaPackageId: string;
let betaPackageId: string;
let archivedPackageId: string;
let alphaServiceId: string;

async function session(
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

  const migrations = new URL("../prisma/migrations/", import.meta.url);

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
    AI_GATEWAY_API_KEY: undefined,
    SUP_JWT_KEY: realtimeTestKey,
  });
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));

  await pool.query(
    "insert into organizers (id, slug, name, published_at) values ($1, 'alpha', 'Alpha Events', now()), ($2, 'beta', 'Beta Events', now())",
    [alphaId, betaId],
  );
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

  const alphaPackage = await pool.query(
    "insert into packages (organizer_id, name, slug, max_guests, price) values ($1, 'Garden Wedding', 'celebration', 50, 10000) returning id",
    [alphaId],
  );
  alphaPackageId = alphaPackage.rows[0].id;
  const otherPackages = await pool.query(
    `insert into packages (organizer_id, name, slug, max_guests, price, published_at, archived_at)
     values ($1, 'Archived', 'archived', 50, 10000, now(), now()),
       ($2, 'Garden Wedding', 'celebration', 80, 20000, now(), null),
       ($2, 'Beta Exclusive', 'beta-exclusive', 80, 20000, now(), null) returning id, slug`,
    [alphaId, betaId],
  );
  archivedPackageId = otherPackages.rows.find(
    ({ slug }) => slug === "archived",
  ).id;
  betaPackageId = otherPackages.rows.find(
    ({ slug }) => slug === "celebration",
  ).id;
  const alphaService = await pool.query(
    "insert into services (organizer_id, name, slug, description, base_price_minor) values ($1, 'Alpha Florals', 'florals', 'Fresh flowers', 100000) returning id",
    [alphaId],
  );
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
});

after(async () => {
  await db?.destroy();
  await pool?.end();

  if (maintenance) {
    await maintenance.query(`DROP DATABASE IF EXISTS "${database}"`);
    await maintenance.end();
  }
});

function request(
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

test("organizer details enforce tenant access, preserve legacy profile and detect stale saves", async () => {
  const path = "/organizer-workspaces/alpha/details";
  assert.equal((await request(path)).status, 401);
  assert.equal((await request(path, stranger)).status, 403);
  assert.equal((await request(path, buyer)).status, 403);
  assert.equal((await request(path, betaAdmin)).status, 403);
  const token = alphaAdmin.slice("em_session=".length);
  const membership = await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role) select $1, user_id, 'admin' from sessions where token_hash = $2 returning user_id",
    [betaId, hashSessionToken(token)],
  );
  const mismatch = await app.request(`/v1${path}`, {
    headers: { cookie: alphaAdmin, "X-Organizer-Slug": "beta" },
  });
  assert.equal(mismatch.status, 403);
  await pool.query(
    "delete from organizer_memberships where organizer_id = $1 and user_id = $2",
    [betaId, membership.rows[0].user_id],
  );
  const original = await (await request(path, alphaAdmin)).json();
  assert.equal(original.details.name, "Alpha Events");
  assert.equal(original.details.introduction, "Alpha public profile");
  const payload = {
    details: {
      ...original.details,
      name: "Alpha Updated",
      primaryContact: { type: "email", value: "  hello@example.com  " },
      introduction: "Visible details",
      serviceArea: "Davao Region",
    },
    expectedVersion: original.version,
  };
  const invalid = await request(
    path,
    alphaAdmin,
    {
      ...payload,
      details: { ...payload.details, mapUrl: "javascript:alert(1)" },
    },
    "PUT",
  );
  assert.equal(invalid.status, 400);
  const saved = await request(path, alphaAdmin, payload, "PUT");
  assert.equal(saved.status, 200);
  const result = await saved.json();
  assert.equal(result.details.primaryContact.value, "hello@example.com");
  assert.equal((await request(path, alphaAdmin, payload, "PUT")).status, 409);
  const publicDetails = await (
    await request("/public/organizers/alpha/details")
  ).json();
  assert.deepEqual(publicDetails, { details: result.details });
  const persisted = await pool.query(
    "select information from business_information where organizer_id = $1",
    [alphaId],
  );
  assert.equal(
    persisted.rows[0].information.about.description,
    "Alpha public profile",
  );
  assert.equal(persisted.rows[0].information.location.city, "Davao");
  await pool.query(
    "update organizers set name = 'Concurrent rename' where id = $1",
    [alphaId],
  );
  assert.equal(
    (
      await request(
        path,
        alphaAdmin,
        { details: result.details, expectedVersion: result.version },
        "PUT",
      )
    ).status,
    409,
  );
  await pool.query(
    "update organizers set name = 'Alpha Events' where id = $1",
    [alphaId],
  );
  const betaPath = "/organizer-workspaces/beta/details";
  const empty = await (await request(betaPath, betaAdmin)).json();
  const firstSave = {
    details: {
      ...empty.details,
      introduction: "Beta public profile",
      serviceArea: "Cebu",
      primaryContact: { type: "phone", value: "0917 123 4567" },
    },
    expectedVersion: empty.version,
  };
  const attempts = await Promise.all([
    request(betaPath, betaAdmin, firstSave, "PUT"),
    request(betaPath, betaAdmin, firstSave, "PUT"),
  ]);
  assert.deepEqual(attempts.map((item) => item.status).sort(), [200, 409]);
  const privateId = randomUUID();
  await pool.query(
    "insert into organizers (id, slug, name) values ($1, 'details-private', 'Private')",
    [privateId],
  );
  assert.equal(
    (await request("/public/organizers/details-private/details")).status,
    404,
  );
  await pool.query("delete from organizers where id = $1", [privateId]);
});

const submission = () => ({
  submissionKey: randomUUID(),
  eventType: "Anniversary",
  contactName: "Test Buyer",
  phoneNumber: "09171234567",
  timeZone: "Asia/Manila",
  requestedDays: [{ date: "2099-07-08", guestCount: 55 }],
  budget: "15000 PHP",
  notes: "Garden setup",
});

test("directory and catalog return only the selected organizer's published listings", async () => {
  const directory = await (await request("/organizer-directory")).json();
  assert.deepEqual(
    directory.organizers.map(({ slug }: { slug: string }) => slug),
    ["alpha", "beta"],
  );
  assert.equal(directory.organizers[0].location, "Davao");
  assert.equal(directory.organizers[0].description, "Alpha public profile");

  const alpha = await (await request("/organizers/alpha/catalog")).json();
  assert.deepEqual(
    alpha.items.map(({ slug }: { slug: string }) => slug),
    ["celebration", "florals"],
  );
  assert.equal(alpha.items[0].id, alphaPackageId);
  assert.equal(alpha.items[0].pricePesos, 10000);

  const beta = await (await request("/organizers/beta/catalog")).json();
  assert.deepEqual(
    beta.items.map(({ slug }: { slug: string }) => slug),
    ["beta-exclusive", "celebration", "garden"],
  );
  assert.equal(beta.items[2].collection, "showcases");
  assert.equal((await request("/organizers/missing/catalog")).status, 404);
});

test("organizer catalog returns package service terms and standalone pricing", async () => {
  await pool.query(
    `insert into package_services (organizer_id, package_id, service_id, included_pax, included_minutes, allow_extra_guests, extra_pax_rate_minor, allow_extra_hours, extra_hour_rate_minor, sort_order)
     values ($1, $2, $3, 50, 180, true, 5000, true, 120000, 0)`,
    [alphaId, alphaPackageId, alphaServiceId],
  );
  try {
    const response = await request("/organizers/alpha/catalog");
    assert.equal(response.status, 200);
    const body = await response.json();
    const pkg = body.items.find(
      (item: { id: string }) => item.id === alphaPackageId,
    );
    assert.deepEqual(pkg.includedServiceIds, [alphaServiceId]);
    assert.deepEqual(pkg.packageServices, [
      {
        serviceId: alphaServiceId,
        includedPax: 50,
        includedMinutes: 180,
        allowExtraGuests: true,
        extraPaxRateMinor: 5000,
        allowExtraHours: true,
        extraHourRateMinor: 120000,
        sortOrder: 0,
        name: "Alpha Florals",
        slug: "florals",
        imageUrl: null,
        standalone: {
          pricingMode: "fixed",
          basePriceMinor: 100000,
          includedPax: null,
          includedMinutes: null,
          extraPaxRateMinor: null,
          extraHourRateMinor: null,
          maximumPax: null,
          maximumMinutes: null,
          minimumPax: null,
          rateUnit: null,
        },
      },
    ]);
  } finally {
    await pool.query(
      "delete from package_services where package_id = $1 and service_id = $2",
      [alphaPackageId, alphaServiceId],
    );
  }
});

test("the chat booking picker lists packages accepted by the legacy booking route", async () => {
  const search = "search=Garden+Wedding";
  const publicPage = await request(`/packages?${search}`);
  assert.equal(publicPage.status, 200);
  assert.deepEqual(
    new Set(
      (await publicPage.json()).packages.map(({ id }: { id: string }) => id),
    ),
    new Set([alphaPackageId, betaPackageId]),
  );

  const bookingPage = await request(`/packages?forBookingRequest=1&${search}`);
  assert.equal(bookingPage.status, 200);
  assert.deepEqual(
    (await bookingPage.json()).packages.map(({ id }: { id: string }) => id),
    [alphaPackageId],
  );

  const firstPage = await request(`/packages?limit=1&${search}`);
  const { nextCursor } = await firstPage.json();
  assert.ok(nextCursor);
  assert.equal(
    (
      await request(
        `/packages?forBookingRequest=1&${search}&cursor=${encodeURIComponent(nextCursor)}`,
      )
    ).status,
    400,
  );
});

test("manual service picker searches only priced services from its organizer and scopes cursors", async (t) => {
  const { rows } = await pool.query(
    `insert into services (organizer_id,name,slug,description,base_price_minor,pricing_mode) values
      ($1,'Other Florals','other-florals','Fresh flowers',30000,'base_excess'),
      ($2,'Unpriced Florals','unpriced-florals','Fresh flowers',0,'rate') returning id`,
    [betaId, alphaId],
  );
  t.after(async () => {
    await pool.query("delete from services where id=any($1)", [
      rows.map((row) => row.id),
    ]);
  });
  const publicPage = await request("/services?search=Fresh+flowers&limit=1");
  const { nextCursor } = await publicPage.json();
  assert.ok(nextCursor);
  const path = "/services?forBookingRequest=1&search=Fresh+flowers";
  const page = await request(path);
  assert.equal(page.status, 200);
  assert.deepEqual(
    (await page.json()).services.map(({ id }: { id: string }) => id),
    [alphaServiceId],
  );
  assert.equal(
    (await request(path + "&cursor=" + encodeURIComponent(nextCursor))).status,
    400,
  );
  assert.deepEqual(
    (await (await request("/services?forBookingRequest=1&search=Other")).json())
      .services,
    [],
  );
});

test("unpublished organizers stay out of public discovery and inquiries, including legacy routes", async () => {
  const privateId = randomUUID();
  await pool.query(
    "insert into organizers (id, slug, name) values ($1, 'private', 'Private Events')",
    [privateId],
  );
  const pkg = await pool.query(
    "insert into packages (organizer_id, name, slug, max_guests, price) values ($1, 'Private Package', 'private-package', 40, 5000) returning id",
    [privateId],
  );
  const service = await pool.query(
    "insert into services (organizer_id, name, slug, description, base_price_minor) values ($1, 'Private Service', 'private-service', 'Hidden', 100000) returning id",
    [privateId],
  );
  const asset = await pool.query(
    "insert into media_assets (organizer_id, kind, source, url) values ($1, 'image', 'sample', '/images/wedding.jpg') returning id",
    [privateId],
  );
  await pool.query(
    "insert into showcase_records (organizer_id, slug, title, description, cover_media_id, published_at) values ($1, 'private-showcase', 'Private Showcase', 'Hidden', $2, now())",
    [privateId, asset.rows[0].id],
  );

  const directory = await (await request("/organizer-directory")).json();
  assert.deepEqual(
    directory.organizers.map(({ slug }: { slug: string }) => slug),
    ["alpha", "beta"],
  );

  for (const path of [
    "/organizers/private/catalog",
    "/organizers/private/catalog/packages/private-package",
    `/packages/${pkg.rows[0].id}`,
    "/packages/slug/private-package",
    `/services/${service.rows[0].id}`,
    "/services/slug/private-service",
    "/showcase-records/private-showcase",
  ])
    assert.equal((await request(path)).status, 404, path);

  assert.equal(
    (await request(`/organizers/${privateId}/inquiries`, buyer, submission()))
      .status,
    404,
  );

  for (const [path, key, id] of [
    ["/packages?limit=50", "packages", pkg.rows[0].id],
    ["/services?limit=50", "services", service.rows[0].id],
    ["/showcase-records?limit=50", "showcases", "private-showcase"],
  ]) {
    const body = await (await request(path)).json();
    assert.equal(
      body[key].some(
        (item: { id: string; slug: string }) =>
          item.id === id || item.slug === id,
      ),
      false,
      path,
    );
  }

  await assert.rejects(
    pool.query(
      "insert into package_services (organizer_id, package_id, service_id) values ($1,$2,$3)",
      [alphaId, alphaPackageId, service.rows[0].id],
    ),
  );
  const linked = await request(`/packages/${alphaPackageId}`);
  assert.equal(linked.status, 200);
  assert.ok(
    !(await linked.json()).services.some(
      (item: { serviceId: string }) => item.serviceId === service.rows[0].id,
    ),
  );

  await pool.query(
    `update packages set contents = '{"inclusions":[],"exclusions":[]}'::jsonb where id = $1`,
    [alphaPackageId],
  );
  assert.equal((await request(`/packages/${alphaPackageId}`)).status, 200);
  assert.equal((await request("/services/slug/florals")).status, 200);
  assert.equal((await request("/showcase-records/garden")).status, 200);
  const platform = await (
    await request("/platform/organizers", platformAdmin)
  ).json();
  assert.ok(
    platform.organizers.some(
      ({ slug }: { slug: string }) => slug === "private",
    ),
  );

  await pool.query("update organizers set published_at = now() where id = $1", [
    privateId,
  ]);
  assert.equal((await request("/organizers/private/catalog")).status, 200);
  assert.equal(
    (await request("/organizers/private/catalog/packages/private-package"))
      .status,
    200,
  );
  assert.equal((await request(`/packages/${pkg.rows[0].id}`)).status, 200);
  assert.equal((await request(`/services/${service.rows[0].id}`)).status, 200);
  assert.equal(
    (await request("/showcase-records/private-showcase")).status,
    200,
  );
  await pool.query("update organizers set published_at = null where id = $1", [
    privateId,
  ]);
});

test("inquiries persist once per customer and organizer, and workspace roles scope their reads and replies", async () => {
  const data = submission();
  const selected = {
    ...data,
    requestedDays: [{ ...data.requestedDays[0], packageId: alphaPackageId }],
  };
  const alphaPath = `/organizers/${alphaId}/inquiries`;
  const betaPath = `/organizers/${betaId}/inquiries`;

  assert.equal((await request(alphaPath, undefined, selected)).status, 401);
  assert.equal((await request(alphaPath, platformAdmin, selected)).status, 403);
  assert.equal(
    (
      await request(alphaPath, buyer, {
        ...data,
        requestedDays: [{ ...data.requestedDays[0], packageId: betaPackageId }],
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(alphaPath, buyer, {
        ...data,
        requestedDays: [
          { ...data.requestedDays[0], packageId: archivedPackageId },
        ],
      })
    ).status,
    404,
  );

  const responses = await Promise.all([
    request(alphaPath, buyer, selected),
    request(alphaPath, buyer, selected),
  ]);

  for (const result of responses)
    assert.equal(result.status, 201, await result.clone().text());

  const [alpha, replay] = await Promise.all(
    responses.map((result) => result.json()),
  );

  assert.deepEqual(replay, alpha);
  const { rows } = await pool.query(
    `select b.id,
      (select count(*) from booking_request_status_history h where h.booking_request_id = b.id)::int as statuses,
      (select count(*) from messages m where m.conversation_id = c.id)::int as messages
      from booking_requests b join conversations c on c.booking_request_id = b.id
      where b.submission_key = $1 and b.organizer_id = $2`,
    [data.submissionKey, alphaId],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, alpha.inquiryId);
  assert.deepEqual([rows[0].statuses, rows[0].messages], [1, 1]);

  const betaResponse = await request(betaPath, buyer, {
    ...data,
    requestedDays: [{ ...data.requestedDays[0], packageId: betaPackageId }],
  });
  assert.equal(betaResponse.status, 201, await betaResponse.clone().text());
  const beta = await betaResponse.json();
  assert.notEqual(beta.inquiryId, alpha.inquiryId);

  const serviceData = submission();
  const serviceResponse = await request(alphaPath, buyer, {
    ...serviceData,
    requestedDays: [
      {
        ...serviceData.requestedDays[0],
        services: [{ serviceId: alphaServiceId }],
      },
    ],
  });
  assert.equal(
    serviceResponse.status,
    201,
    await serviceResponse.clone().text(),
  );
  const service = await serviceResponse.json();

  const memberships = await (
    await request("/organizer-workspaces", alphaAdmin)
  ).json();
  assert.deepEqual(memberships.organizers, [
    { id: alphaId, slug: "alpha", name: "Alpha Events" },
  ]);
  const profile = await (await request("/me", memberSystemAdmin)).json();
  assert.deepEqual(profile.organizerMemberships, [
    {
      ...memberships.organizers[0],
      role: "admin",
      isPublic: true,
      setupRequired: false,
    },
  ]);

  assert.equal((await request("/organizer-workspaces", buyer)).status, 200);
  assert.equal(
    (await request("/organizer-workspaces", systemAdmin)).status,
    403,
  );

  for (const cookie of [stranger, systemAdmin, platformAdmin]) {
    assert.equal(
      (await request("/organizer-workspaces/alpha/conversations", cookie))
        .status,
      403,
    );
  }

  const alphaInboxPath = "/organizer-workspaces/alpha/conversations";
  const betaInboxPath = "/organizer-workspaces/beta/conversations";
  assert.equal((await request(alphaInboxPath)).status, 401);
  assert.equal((await request(betaInboxPath, alphaAdmin)).status, 403);
  const alphaInbox = await (
    await request(alphaInboxPath + "?limit=1", alphaAdmin)
  ).json();
  assert.deepEqual(
    alphaInbox.conversations.map(({ id }: { id: string }) => id),
    [service.conversationId],
  );
  assert.ok(alphaInbox.nextCursor);
  assert.equal(
    (
      await request(
        betaInboxPath + "?cursor=" + encodeURIComponent(alphaInbox.nextCursor),
        betaAdmin,
      )
    ).status,
    400,
  );
  const pageTwo = await (
    await request(
      alphaInboxPath + "?cursor=" + encodeURIComponent(alphaInbox.nextCursor),
      alphaAdmin,
    )
  ).json();
  assert.deepEqual(
    pageTwo.conversations.map(({ id }: { id: string }) => id),
    [alpha.conversationId],
  );
  const betaInbox = await (await request(betaInboxPath, betaAdmin)).json();
  assert.deepEqual(
    betaInbox.conversations.map(({ id }: { id: string }) => id),
    [beta.conversationId],
  );

  const alphaBookingPath =
    "/organizer-workspaces/alpha/inquiries/" + alpha.inquiryId;
  const betaBookingPath =
    "/organizer-workspaces/beta/inquiries/" + beta.inquiryId;
  const alphaThreadPath = `${alphaInboxPath}/${alpha.conversationId}`;
  assert.equal(
    (await request(`${alphaInboxPath}/${beta.conversationId}`, alphaAdmin))
      .status,
    404,
  );
  assert.equal(
    (
      await request(
        `/organizer-workspaces/alpha/inquiries/${beta.inquiryId}`,
        alphaAdmin,
      )
    ).status,
    404,
  );

  const { bookingRequest: alphaBooking } = await (
    await request(alphaBookingPath, alphaAdmin)
  ).json();
  assert.equal(alphaBooking.eventDays[0].packageId, alphaPackageId);
  assert.equal(alphaBooking.organizerName, "Alpha Events");
  assert.equal(alphaBooking.eventDays[0].guestCount, 55);
  assert.equal(alphaBooking.eventDays[0].packageMaxGuests, 50);
  assert.equal(alphaBooking.status, "under_review");
  assert.equal(alphaBooking.inquiryDetails.budget, "15000 PHP");
  const { bookingRequest: betaBooking } = await (
    await request(betaBookingPath, betaAdmin)
  ).json();
  assert.equal(betaBooking.eventDays[0].packageId, betaPackageId);
  assert.equal(alphaBooking.eventDays[0].packageName, "Garden Wedding");
  assert.equal(
    betaBooking.eventDays[0].packageName,
    alphaBooking.eventDays[0].packageName,
  );
  assert.equal(betaBooking.inquiryDetails.notes, "Garden setup");
  const serviceThread = await (
    await request(`${alphaInboxPath}/${service.conversationId}`, alphaAdmin)
  ).json();
  assert.equal(serviceThread.messages[0].body, "Garden setup");

  const reply = { requestId: randomUUID(), body: "Hello from Alpha Events" };
  assert.equal(
    (
      await request(
        `${alphaInboxPath}/${beta.conversationId}/messages`,
        alphaAdmin,
        reply,
      )
    ).status,
    404,
  );
  const organizerReply = await request(
    alphaThreadPath + "/messages",
    alphaAdmin,
    reply,
  );
  assert.equal(organizerReply.status, 201, await organizerReply.clone().text());
  const repeatedReply = await request(
    alphaThreadPath + "/messages",
    alphaAdmin,
    reply,
  );
  assert.deepEqual(await repeatedReply.json(), await organizerReply.json());

  const customerBookingPath = "/booking-requests/" + alpha.inquiryId;
  const customerThreadPath = "/messages/conversations/" + alpha.conversationId;
  assert.equal((await request(customerBookingPath, buyer)).status, 200);
  assert.equal((await request(customerBookingPath, stranger)).status, 404);
  assert.equal((await request(customerThreadPath, stranger)).status, 404);
  const customerInbox = await (
    await request("/messages/conversations", buyer)
  ).json();
  assert.deepEqual(
    new Set(customerInbox.conversations.map(({ id }: { id: string }) => id)),
    new Set([
      alpha.conversationId,
      beta.conversationId,
      service.conversationId,
    ]),
  );

  const customerEvents = await (
    await request("/booking-requests/mine", buyer)
  ).json();
  assert.deepEqual(
    new Set(customerEvents.bookingRequests.map(({ id }: { id: string }) => id)),
    new Set([alpha.inquiryId, beta.inquiryId, service.inquiryId]),
  );

  const customerThread = await (
    await request(customerThreadPath, buyer)
  ).json();
  assert.equal(customerThread.conversation.aiEnabled, false);
  assert.equal(customerThread.conversation.organizerName, "Alpha Events");
  assert.equal(customerThread.conversation.textOnly, false);
  assert.equal(customerThread.messages.at(-1).body, reply.body);
  const customerReply = {
    conversationId: alpha.conversationId,
    requestId: randomUUID(),
    body: "Thanks, Alpha Events",
  };
  assert.equal(
    (await request("/messages/conversation/messages", stranger, customerReply))
      .status,
    404,
  );
  const customerSent = await request(
    "/messages/conversation/messages",
    buyer,
    customerReply,
  );
  assert.equal(customerSent.status, 201);
  assert.equal((await customerSent.json()).assistantMessage, null);
  const organizerThread = await (
    await request(alphaThreadPath, alphaAdmin)
  ).json();
  assert.equal(organizerThread.messages.at(-1).body, customerReply.body);

  assert.equal(
    (await request("/admin/conversations/" + alpha.conversationId, systemAdmin))
      .status,
    403,
  );
  assert.equal(
    (
      await request(
        "/admin/conversations/" + alpha.conversationId + "/ai",
        systemAdmin,
        { aiEnabled: true, expectedAiVersion: 0 },
        "PATCH",
      )
    ).status,
    403,
  );
  assert.equal(
    (await request("/admin/booking-requests/" + alpha.inquiryId, systemAdmin))
      .status,
    403,
  );
  assert.equal(
    (
      await request(
        "/admin/booking-requests/" + alpha.inquiryId + "/quotations",
        systemAdmin,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request("/auth/realtime-token", systemAdmin, {
        conversationId: alpha.conversationId,
      })
    ).status,
    404,
  );
  assert.equal(
    (await request("/admin/conversations", systemAdmin)).status,
    403,
  );
  assert.equal(
    (await request("/admin/booking-requests", systemAdmin)).status,
    403,
  );

  assert.equal(
    Number(
      (await pool.query("select count(*) from booking_requests")).rows[0].count,
    ),
    3,
  );
  // The two staff notifications send no email, and nothing else is queued.
  assert.deepEqual(
    (
      await pool.query(
        "select type, count(*)::int from background_jobs group by type",
      )
    ).rows,
    [{ type: "send_notification_email", count: 5 }],
  );
  assert.equal(
    Number(
      (await pool.query("select count(*) from notifications")).rows[0].count,
    ),
    7,
  );
});

test("Edge dispatch exposes the same organizer routes and OpenAPI document", async () => {
  const { app: edge } = await import("../src/edge/server.js");
  const response = await edge.request("/v1/organizers/alpha/catalog");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).organizer.id, alphaId);

  const workspaces = await edge.request("/v1/organizer-workspaces", {
    headers: { cookie: betaAdmin },
  });
  assert.deepEqual(await workspaces.json(), {
    organizers: [{ id: betaId, slug: "beta", name: "Beta Events" }],
  });

  const documentation = await edge.request("/openapi.json");
  assert.equal(documentation.status, 200);
  const { paths } = await documentation.json();
  assert.ok(paths["/v1/organizers/{organizerId}/inquiries"].post);
  assert.ok(paths["/v1/organizer-operations/inquiries/{id}/catalog"].get);
  assert.ok(paths["/v1/organizer-operations/inquiries/{id}/clear-wait"].post);
  const confirmationPath =
    "/v1/organizer-operations/inquiries/{id}/confirmation";
  assert.ok(paths[confirmationPath].get);
  assert.ok(paths[confirmationPath].post);
  assert.deepEqual(
    paths[confirmationPath].get.parameters.map(
      ({ name }: { name: string }) => name,
    ),
    ["id"],
  );
  const confirmBody =
    paths[confirmationPath].post.requestBody.content["application/json"].schema;
  assert.deepEqual(confirmBody.required, ["quotationId"]);
  assert.equal(confirmBody.additionalProperties, false);
  assert.equal(paths[`${confirmationPath}/budget`], undefined);
  assert.equal(paths[`${confirmationPath}/rule`], undefined);
  const deskResponse = await edge.request(
    "/v1/organizer-operations/inquiries?filter=new",
    {
      headers: { cookie: alphaAdmin, "X-Organizer-Id": alphaId },
    },
  );
  assert.equal(deskResponse.status, 200);
  assert.equal(typeof (await deskResponse.json()).counts.history, "number");
  assert.ok(
    paths["/v1/organizer-workspaces/{slug}/conversations/{id}/messages"].post,
  );
});

test("ordinary bookings remain scoped to their organizer in multi-organizer mode", async () => {
  const { notes, requestedDays, ...fields } = submission();
  const created = await request("/booking-requests", buyer, {
    ...fields,
    requestedDays: [{ ...requestedDays[0], packageId: alphaPackageId }],
    specialRequests: notes,
  });
  assert.equal(created.status, 201, await created.clone().text());

  const { bookingRequest } = await created.json();
  const bookingPath = "/admin/booking-requests/" + bookingRequest.id;
  assert.equal((await request(bookingPath, systemAdmin)).status, 403);
  assert.equal((await request(bookingPath, memberSystemAdmin)).status, 403);
  assert.equal(
    (
      await request(
        "/organizer-workspaces/alpha/inquiries/" + bookingRequest.id,
        alphaAdmin,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await request(
        "/organizer-workspaces/beta/inquiries/" + bookingRequest.id,
        betaAdmin,
      )
    ).status,
    404,
  );
  const { conversations } = await (
    await request("/organizer-workspaces/alpha/conversations", alphaAdmin)
  ).json();

  const conversation = conversations.find(
    ({ bookingRequestId }: { bookingRequestId: string }) =>
      bookingRequestId === bookingRequest.id,
  );

  assert.equal(conversation.textOnly, false);
  assert.equal(
    (
      await request(
        `/admin/conversations/${conversation.id}/messages`,
        alphaAdmin,
        { body: "Reply" },
      )
    ).status,
    403,
  );
});

test("inquiry rejects flexible dates and invalid daily selections without partial writes", async () => {
  const venue = await pool.query(
    "insert into venues (organizer_id, name, slug, published_at) values ($1, 'Garden Hall', 'inquiry-hall', now()) returning id",
    [alphaId],
  );
  const otherService = await pool.query(
    "insert into services (organizer_id, name, slug, description) values ($1, 'Beta Music', 'inquiry-beta', 'Music') returning id",
    [betaId],
  );
  const path = `/organizers/${alphaId}/inquiries`;
  const base = submission();
  const day = {
    date: "2099-07-08",
    guestCount: 55,
    packageId: alphaPackageId,
    venueId: venue.rows[0].id,
    services: [
      { serviceId: alphaServiceId, requestedHours: 3, notes: "Ivory roses" },
    ],
  };

  for (const invalid of [
    { requestedDays: [] },
    {
      requestedDays: [day],
      dateFlexible: true,
      datePreference: "Any Saturday",
    },
    { requestedDays: [{}] },
    {
      requestedDays: [
        {
          ...day,
          services: [
            { serviceId: alphaServiceId },
            { serviceId: alphaServiceId },
          ],
        },
      ],
    },
    { requestedDays: [{ ...day, services: [{ customName: "Host" }] }] },
  ]) {
    const submissionKey = randomUUID();
    const response = await request(path, buyer, {
      ...base,
      submissionKey,
      ...invalid,
    });
    assert.equal(response.status, 400, await response.clone().text());
    assert.equal(
      (
        await pool.query(
          "select id from booking_requests where submission_key = $1",
          [submissionKey],
        )
      ).rowCount,
      0,
    );
  }

  for (const selection of [
    { packageId: betaPackageId },
    { packageId: archivedPackageId },
    { venueId: randomUUID() },
    { services: [{ serviceId: otherService.rows[0].id }] },
  ]) {
    const submissionKey = randomUUID();
    const response = await request(path, buyer, {
      ...base,
      submissionKey,
      requestedDays: [{ ...day, ...selection }],
    });
    assert.equal(response.status, 404, await response.clone().text());
    assert.equal(
      (
        await pool.query(
          "select id from booking_requests where submission_key = $1",
          [submissionKey],
        )
      ).rowCount,
      0,
    );
  }

  const input = { ...base, requestedDays: [day] };
  const responses = await Promise.all([
    request(path, buyer, input),
    request(path, buyer, input),
  ]);

  for (const response of responses)
    assert.equal(response.status, 201, await response.clone().text());

  const [receipt, retry] = await Promise.all(
    responses.map((response) => response.json()),
  );

  assert.deepEqual(retry, receipt);
  const saved = await pool.query(
    `select d.event_date::text as date, d.guest_count, p.package_id, v.venue_id,
      s.service_id, s.requested_hours::text as hours, s.notes
     from event_days d join event_days_package p on p.event_day_id = d.id
     join event_days_venue v on v.event_day_id = d.id
     join event_days_services s on s.event_day_id = d.id
     where d.booking_request_id = $1`,
    [receipt.inquiryId],
  );
  assert.deepEqual(saved.rows, [
    {
      date: day.date,
      guest_count: 55,
      package_id: alphaPackageId,
      venue_id: venue.rows[0].id,
      service_id: alphaServiceId,
      hours: "3",
      notes: "Ivory roses",
    },
  ]);
});

test("My events filters use daily selections across pages and stay customer scoped", async () => {
  const {
    rows: [venue],
  } = await pool.query(
    "insert into venues (organizer_id, name, slug, published_at) values ($1, 'Courtyard', 'filters-courtyard', now()) returning id",
    [alphaId],
  );
  const {
    rows: [betaService],
  } = await pool.query(
    "insert into services (organizer_id, name, slug, description, base_price_minor, published_at) values ($1, 'Alpha Florals', 'filter-florals', 'Fresh flowers', 100000, now()) returning id",
    [betaId],
  );
  const {
    rows: [organizerService, dayService],
  } = await pool.query(
    `insert into services (organizer_id, name, slug, description, base_price_minor, published_at)
     values ($1, 'Organizer Florals', 'filter-organizer-florals', 'Flowers', 100000, now()),
       ($1, 'Day Florals', 'filter-day-florals', 'Flowers', 100000, now()) returning id`,
    [alphaId],
  );

  async function submit(organizerId: string, day: Record<string, unknown>) {
    const result = await request(
      `/organizers/${organizerId}/inquiries`,
      buyer,
      { ...submission(), requestedDays: [{ date: "2099-07-08", ...day }] },
    );
    assert.equal(result.status, 201, await result.clone().text());

    return (await result.json()).inquiryId as string;
  }

  const older = await submit(alphaId, {
    packageId: alphaPackageId,
    services: [{ serviceId: alphaServiceId }],
    venueId: venue.id,
  });
  const newer = await submit(betaId, {
    packageId: betaPackageId,
    services: [{ serviceId: betaService.id }],
  });
  const latest = await submit(alphaId, {
    packageId: alphaPackageId,
    services: [{ serviceId: alphaServiceId }],
  });

  await pool.query(
    `insert into event_days_services (event_day_id, service_id, added_by)
     select id, $2, 'organizer' from event_days where booking_request_id=$1`,
    [older, organizerService.id],
  );
  await pool.query(
    `insert into event_days_services (event_day_id, service_id, added_by)
     select id, $2, 'customer' from event_days where booking_request_id=$1`,
    [older, dayService.id],
  );

  const path = "/booking-requests/mine";

  async function page(query: string, cookie = buyer) {
    const result = await request(`${path}?${query}`, cookie);
    assert.equal(result.status, 200, await result.clone().text());

    return result.json();
  }

  const first = await page("limit=1&includeFilterOptions=true");
  assert.equal(first.bookingRequests[0].id, latest);
  assert.ok(first.nextCursor);
  assert.deepEqual(
    new Set(
      first.filterOptions.packages
        .filter(({ name }: { name: string }) => name === "Garden Wedding")
        .map(({ id }: { id: string }) => id),
    ),
    new Set([alphaPackageId, betaPackageId]),
  );
  assert.deepEqual(
    new Set(
      first.filterOptions.services
        .filter(({ name }: { name: string }) => name === "Alpha Florals")
        .map(({ id }: { id: string }) => id),
    ),
    new Set([alphaServiceId, betaService.id]),
  );
  assert.deepEqual(
    first.filterOptions.venues.find(
      ({ id }: { id: string }) => id === venue.id,
    ),
    {
      id: venue.id,
      name: "Courtyard",
      organizerId: alphaId,
    },
  );

  for (const filter of [
    `organizerId=${betaId}`,
    `packageId=${betaPackageId}`,
    `serviceId=${betaService.id}`,
  ]) {
    const result = await page(`limit=1&${filter}`);
    assert.equal(result.bookingRequests[0]?.id, newer);
    assert.equal("filterOptions" in result, false);
  }

  const venueResult = await page(
    `venueId=${venue.id}&includeFilterOptions=true`,
  );
  assert.deepEqual(
    venueResult.bookingRequests.map(({ id }: { id: string }) => id),
    [older],
  );
  assert.deepEqual(venueResult.filterOptions, first.filterOptions);

  const combined = await page(
    `limit=1&organizerId=${alphaId}&serviceId=${alphaServiceId}`,
  );
  assert.equal(combined.bookingRequests[0].id, latest);
  assert.ok(combined.nextCursor);
  const next = await page(
    `limit=1&serviceId=${alphaServiceId.toUpperCase()}&cursor=${combined.nextCursor}&organizerId=${alphaId}`,
  );
  assert.equal(next.bookingRequests[0].id, older);
  assert.equal(
    (await page(`limit=1&packageId=${alphaPackageId}&venueId=${venue.id}`))
      .bookingRequests[0].id,
    older,
  );

  for (const serviceId of [organizerService.id, dayService.id]) {
    assert.equal(
      (await page(`serviceId=${serviceId}`)).bookingRequests[0].id,
      older,
    );
  }

  for (const filter of [
    `packageId=${archivedPackageId}&venueId=${venue.id}`,
    `organizerId=${betaId}&venueId=${venue.id}`,
  ]) {
    assert.deepEqual((await page(filter)).bookingRequests, []);
  }

  for (const query of [
    "organizerId=nope",
    "packageId=nope",
    "serviceId=nope",
    "venueId=nope",
    `venueId=${venue.id}&cursor=${first.nextCursor}`,
  ]) {
    assert.equal((await request(`${path}?${query}`, buyer)).status, 400);
  }

  const other = await page(
    `venueId=${venue.id}&includeFilterOptions=true`,
    stranger,
  );
  assert.deepEqual(other.bookingRequests, []);
  assert.ok(
    !other.filterOptions.venues.some(
      ({ id }: { id: string }) => id === venue.id,
    ),
  );
  assert.equal(
    (await request(`${path}?cursor=${first.nextCursor}`, stranger)).status,
    400,
  );
  assert.equal(
    (await request(`/booking-requests/${older}`, stranger)).status,
    404,
  );
});

test("Messages inquiry and the legacy form can compete for the same thread and package", async () => {
  const { id: customerId } = await db
    .selectFrom("users")
    .select("id")
    .where("email", "=", "Stranger@example.test")
    .executeTakeFirstOrThrow();
  const { id: conversationId } = await db
    .insertInto("conversations")
    .values({ customer_id: customerId, organizer_id: alphaId })
    .returning("id")
    .executeTakeFirstOrThrow();
  const reviewed = submission();
  const legacy = {
    conversationId,
    submissionKey: reviewed.submissionKey,
    eventType: reviewed.eventType,
    contactName: reviewed.contactName,
    phoneNumber: reviewed.phoneNumber,
    timeZone: reviewed.timeZone,
    requestedDays: [
      { ...reviewed.requestedDays[0], packageId: alphaPackageId },
    ],
  };

  const results = await Promise.all([
    request("/booking-requests", stranger, legacy),
    request(`/organizers/${alphaId}/inquiries`, stranger, {
      ...reviewed,
      conversationId,
      requestedDays: legacy.requestedDays,
    }),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
  const reread = await (
    await request(`/messages/conversations/${conversationId}`, stranger)
  ).json();
  assert.ok(reread.conversation.bookingRequestId);
});

test("closed storefront replay, atomic recovery, and member inbox notification revocation", async (t) => {
  const path = `/organizers/${alphaId}/inquiries`;
  const memberPath = `/organizer-workspaces/${alphaId}`;
  const operationsPath = "/organizer-operations";
  const memberId = (await (await request("/me", buyer)).json()).id;
  const platformId = (await (await request("/me", platformAdmin)).json()).id;
  const submitted = submission();
  const input = {
    ...submitted,
    requestedDays: [
      { ...submitted.requestedDays[0], packageId: alphaPackageId },
    ],
  };

  const operations = (suffix: string, cookie: string, id = alphaId) =>
    app.request(`/v1${operationsPath}${suffix}`, {
      headers: { cookie, "X-Organizer-Id": id },
    });

  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'customer'), ($3, $4, 'customer')",
    [betaId, memberId, alphaId, platformId],
  );

  t.after(async () => {
    await pool.query(
      "update organizers set published_at=now(), slug='alpha', name='Alpha Events' where id=$1",
      [alphaId],
    );
    await pool.query("update packages set archived_at=null where id=$1", [
      alphaPackageId,
    ]);
    await pool.query(
      "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'customer') on conflict do nothing",
      [alphaId, memberId],
    );
    await pool.query(
      "delete from organizer_memberships where (organizer_id, user_id) in (($1, $2), ($3, $4))",
      [betaId, memberId, alphaId, platformId],
    );
  });

  // Force the linked conversation insert to fail inside this submission's transaction.
  await pool.query(`
    create function fail_inquiry_conversation() returns trigger language plpgsql as $$
    begin
      raise exception 'fixture rejects conversation write';
    end $$;
    create trigger fail_inquiry_conversation before insert on conversations
      for each row execute function fail_inquiry_conversation();
  `);

  try {
    assert.equal(
      (
        await request(path, buyer, {
          ...input,
          expectedCustomerId: randomUUID(),
        })
      ).status,
      403,
    );
    const before = await pool.query("select count(*) from notifications");
    assert.equal((await request(path, buyer, input)).status, 500);
    assert.equal(
      (
        await pool.query(
          "select id from booking_requests where submission_key = $1",
          [input.submissionKey],
        )
      ).rowCount,
      0,
    );
    assert.deepEqual(
      (await pool.query("select count(*) from notifications")).rows,
      before.rows,
    );
  } finally {
    await pool.query(
      "drop trigger fail_inquiry_conversation on conversations; drop function fail_inquiry_conversation()",
    );
  }

  const response = await request(path, buyer, input);
  assert.equal(response.status, 201, await response.clone().text());
  const receipt = await response.json();

  const customerFollowUp = await request(
    "/messages/conversation/messages",
    buyer,
    {
      conversationId: receipt.conversationId,
      requestId: randomUUID(),
      body: "We now expect 75 guests.",
    },
  );
  assert.equal(customerFollowUp.status, 201);

  await pool.query(
    "update organizers set published_at = null, slug = 'alpha-renamed', name = 'Alpha Events Renamed' where id = $1",
    [alphaId],
  );
  await pool.query("update packages set archived_at = now() where id = $1", [
    alphaPackageId,
  ]);

  const retry = await request(path, buyer, input);
  assert.equal(retry.status, 201);
  assert.deepEqual(await retry.json(), receipt);

  for (const [cookie, body] of [
    [buyer, { ...input, submissionKey: randomUUID() }],
    [stranger, input],
  ] as const) {
    const closed = await request(path, cookie, body);
    assert.equal(closed.status, 404);
    assert.equal((await closed.json()).code, "storefront_closed");
  }

  const customerRecord = await (
    await request(`/booking-requests/${receipt.inquiryId}`, buyer)
  ).json();
  assert.equal(customerRecord.bookingRequest.id, receipt.inquiryId);
  assert.equal(
    customerRecord.bookingRequest.organizerName,
    "Alpha Events Renamed",
  );
  assert.equal(customerRecord.bookingRequest.inquiryDetails.notes, input.notes);
  const inquiry = await operations(`/inquiries/${receipt.inquiryId}`, buyer);
  assert.equal(inquiry.status, 200);
  assert.equal((await inquiry.json()).bookingRequest.id, receipt.inquiryId);
  assert.equal(
    (await operations(`/inquiries/${receipt.inquiryId}`, buyer, betaId)).status,
    404,
  );
  assert.equal(
    (await operations(`/inquiries/${receipt.inquiryId}`, betaAdmin)).status,
    403,
  );
  assert.equal(
    (await operations(`/inquiries/${receipt.inquiryId}`, platformAdmin)).status,
    200,
  );
  assert.equal(
    (await operations("/schedule?month=2099-08-01", buyer)).status,
    403,
  );
  assert.equal((await request(`${memberPath}/details`, buyer)).status, 403);

  const threadPath = `${memberPath}/conversations/${receipt.conversationId}`;
  assert.equal((await request(threadPath, stranger)).status, 403);
  const thread = await (await request(threadPath, buyer)).json();
  assert.equal(thread.conversation.bookingRequestId, receipt.inquiryId);
  assert.equal(thread.messages.at(-1).body, "We now expect 75 guests.");
  const reply = { requestId: randomUUID(), body: "We received your update." };
  assert.equal(
    (await request(`${threadPath}/messages`, platformAdmin, reply)).status,
    201,
  );

  const customerThread = await (
    await request(`/messages/conversations/${receipt.conversationId}`, buyer)
  ).json();
  assert.equal(customerThread.messages.at(-1).body, reply.body);

  const notificationsPath = `/notifications?organizerId=${alphaId}&includeBookingDetails=1`;
  const notifications = await (await request(notificationsPath, buyer)).json();

  const notification = notifications.notifications.find(
    (item: { payload: { bookingRequestId?: string } }) =>
      item.payload.bookingRequestId === receipt.inquiryId,
  );

  assert.equal(notification.payload.organizerId, alphaId);
  assert.equal(notification.payload.bookingRequestId, receipt.inquiryId);
  assert.equal(notification.booking.eventType, input.eventType);
  const unrelated = await (await request(notificationsPath, betaAdmin)).json();
  assert.deepEqual(unrelated, {
    notifications: [],
    unreadCount: 0,
    nextCursor: null,
  });

  await pool.query(
    "delete from organizer_memberships where organizer_id = $1 and user_id = $2",
    [alphaId, memberId],
  );
  assert.equal((await operations("/inquiries", buyer)).status, 403);
  assert.equal((await request(threadPath, buyer)).status, 403);
  assert.equal(
    (await request(`${threadPath}/messages`, buyer, reply)).status,
    403,
  );
  assert.equal(
    (await request(`/notifications/${notification.id}/read`, buyer, {})).status,
    404,
  );
  assert.deepEqual(
    await (await request(notificationsPath, buyer)).json(),
    unrelated,
  );
  assert.equal(
    (await request(`/booking-requests/${receipt.inquiryId}`, buyer)).status,
    200,
  );
});

type InquiryCall = (
  suffix: string,
  status: number,
  body?: unknown,
) => ReturnType<typeof expectDeskResponse>;

async function currentQuoteInput(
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
    terms: null,
    items: basis.items.map(({ item }) => item),
  };
}

async function draftInquiryDay(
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

async function activeInquiryDayIds(inquiryId: string) {
  const { rows } = await pool.query<{ id: string }>(
    "select id from event_days where booking_request_id = $1 and status in ('requested', 'scheduled') order by id",
    [inquiryId],
  );

  return rows.map(({ id }) => id);
}

// Sends one booking quotation covering every active event day. Each day gets a
// reviewed draft first; per-day draft fields can be overridden through
// `drafts[eventDayId]` and expected pending review IDs through `pendingReviews`.
async function sendInquiryQuotation(
  call: InquiryCall,
  inquiryId: string,
  options: {
    drafts?: Record<string, Record<string, unknown>>;
    pendingReviews?: Record<string, string[]>;
    terms?: string | null;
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
    terms: options.terms ?? null,
    expiryDays: options.expiryDays ?? null,
    downPayment: options.downPayment ?? null,
  });

  return bookingQuotationSchema.parse(
    (result as { quotation: unknown }).quotation,
  );
}

function quotationDay<T extends { eventDayId: string }>(
  quotation: { days: T[] },
  dayId: string,
): T {
  const day = quotation.days.find(({ eventDayId }) => eventDayId === dayId);

  assert.ok(day, `quotation day ${dayId} missing`);

  return day;
}

async function changeDayWorkflow(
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

function eventDayPlan(day: BookingEventDay) {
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

async function pendingReviews(quotationId: string) {
  const result = await pool.query<{ id: string }>(
    "select id from event_days_quotation_reviews where quotation_id = $1 and status = 'pending' order by id",
    [quotationId],
  );

  return result.rows.map(({ id }) => id);
}

const inquiryCaller =
  (id: string, organizerId: string, actor: string): InquiryCall =>
  (suffix, status, body) =>
    expectDeskResponse(
      desk(`/inquiries/${id}${suffix}`, body, organizerId, actor),
      status,
    );

test("organizers can quote and revise package-free storefront inquiries within their own workspace", async () => {
  const {
    rows: [service],
  } = await pool.query(
    "insert into services (organizer_id, name, slug, description, pricing_mode, base_price_minor, included_minutes, extra_hour_rate_minor, published_at) values ($1, 'Beta Styling', 'quote-styling', 'Styling', 'base_excess', 150000, 60, 150000, now()) returning id",
    [betaId],
  );
  const created = await expectDeskResponse(
    request(`/organizers/${betaId}/inquiries`, buyer, {
      ...submission(),
      requestedDays: [
        {
          date: "2099-07-11",
          startsAt: "2099-07-11T02:00:00Z",
          endsAt: "2099-07-11T05:00:00Z",
          guestCount: 100,
          notes: "Customer garden",
          services: [{ serviceId: service.id, requestedHours: 3 }],
        },
      ],
    }),
    201,
  );
  const { inquiryId, conversationId } = created;
  const call = inquiryCaller(inquiryId, betaId, betaAdmin);
  const { bookingRequest } = await call("", 200);
  const day = bookingEventDaySchema.parse(bookingRequest.eventDays[0]);
  assert.equal(day.packageId, null);
  assert.equal(day.guestCount, 100);
  assert.equal(day.notes, "Customer garden");
  assert.equal(day.services[0]?.requestedHours, 3);
  const preparePath = `/quotations/prepare?eventDayId=${day.id}`;
  const historyPath = `/quotations?eventDayId=${day.id}`;
  await inquiryCaller(inquiryId, alphaId, alphaAdmin)(historyPath, 404);
  await inquiryCaller(inquiryId, betaId, alphaAdmin)(preparePath, 403);
  await inquiryCaller(inquiryId, betaId, buyer)(historyPath, 403);
  await changeDayWorkflow(
    call,
    {
      kind: "save_day",
      eventDayId: day.id,
      day: {
        ...eventDayPlan(day),
        services: [{ serviceId: alphaServiceId, requestedHours: 3 }],
      },
    },
    404,
  );

  const preparation = quotationPreparationSchema.parse(
    (await call(preparePath, 200)).preparation,
  );
  assert.equal(preparation.eventDayId, day.id);
  // One included hour plus two additional hours at the service's own rate.
  assert.deepEqual(
    preparation.items.map(({ item, amountMinor }) => [
      item.serviceId,
      item.part,
      item.quantity,
      amountMinor,
    ]),
    [
      [service.id, "base", 1, 150000],
      [service.id, "hours", 2, 300000],
    ],
  );

  const fee = (name: string, amountMinor: number, sortOrder: number) => ({
    id: randomUUID(),
    type: "fee" as const,
    name,
    description: null,
    fixedPriceMinor: amountMinor,
    sortOrder,
    packageId: null,
    venueId: null,
    serviceId: null,
    totalHours: null,
  });

  assert.equal(day.endsAt, null);
  const timedDay = inquiryWorkflowSchema.parse(
    await changeDayWorkflow(call, {
      kind: "save_day",
      eventDayId: day.id,
      day: { ...eventDayPlan(day), endsAt: "2099-07-11T05:00:00Z" },
    }),
  ).days[0]!;
  const basis = await currentQuoteInput(call, day.id);
  const venueFee = fee("Venue fee", 250000, basis.items.length);
  const draftInput = {
    ...basis,
    reviewed: true,
    items: [...basis.items, venueFee],
  };
  await call("/quotations/send", 400, {
    requestId: randomUUID(),
    days: [],
    terms: null,
    expiryDays: null,
    downPayment: null,
  });
  await call("/quotations/draft", 400, {
    ...draftInput,
    expectedScopeRevision: undefined,
  });
  await call("/quotations/draft", 409, {
    ...draftInput,
    expectedScopeRevision: "0".repeat(64),
  });
  const { draft } = await call("/quotations/draft", 200, draftInput);

  const sendBody = (
    expectedDraftRevision: string,
    requestId = randomUUID(),
  ) => ({
    requestId,
    days: [
      {
        eventDayId: day.id,
        expectedDraftRevision,
        expectedPendingReviewIds: [],
      },
    ],
    terms: null,
    expiryDays: null,
    downPayment: null,
  });

  await call("/quotations/send", 409, sendBody(randomUUID()));
  await inquiryCaller(inquiryId, alphaId, alphaAdmin)(
    "/quotations/send",
    404,
    sendBody(draft.revision),
  );
  await changeDayWorkflow(call, { kind: "confirm_day", eventDayId: day.id });
  const sendRequestId = randomUUID();
  const original = bookingQuotationSchema.parse(
    (
      await call(
        "/quotations/send",
        200,
        sendBody(draft.revision, sendRequestId),
      )
    ).quotation,
  );
  const originalDay = quotationDay(original, day.id);
  assert.equal(original.version, 1);
  assert.equal(original.totalAmountMinor, 700000);
  assert.deepEqual(
    originalDay.items.map(({ type }) => type),
    ["service", "service", "fee"],
  );
  const { app: edge } = await import("../src/edge/server.js");
  const replay = await expectDeskResponse(
    edge.request(
      `/v1/organizer-operations/inquiries/${inquiryId}/quotations/send`,
      {
        method: "POST",
        headers: {
          cookie: betaAdmin,
          "X-Organizer-Id": betaId,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(sendBody(draft.revision, sendRequestId)),
      },
    ),
  );
  assert.deepEqual(replay.quotation, original);

  await changeDayWorkflow(call, {
    kind: "save_day",
    eventDayId: day.id,
    day: { ...eventDayPlan(timedDay), guestCount: 120 },
  });
  const next = await currentQuoteInput(
    call,
    day.id,
    "Customer asked about pricing for 120 guests",
  );
  const revisedItems = [
    ...next.items,
    venueFee,
    fee("20 additional guests", 100000, 2),
  ];
  const { result: revisedDraft } = await draftInquiryDay(call, day.id, {
    revisionReason: "Customer asked about pricing for 120 guests",
    items: revisedItems,
  });
  const revisedRevision = (revisedDraft as { draft: { revision: string } })
    .draft.revision;
  const reviews = await pendingReviews(originalDay.id);
  assert.equal(reviews.length, 1);

  const revisedBody = (
    expectedPendingReviewIds: string[],
    requestId = randomUUID(),
  ) => ({
    requestId,
    days: [
      {
        eventDayId: day.id,
        expectedDraftRevision: revisedRevision,
        expectedPendingReviewIds,
      },
    ],
    terms: null,
    expiryDays: null,
    downPayment: null,
  });

  await call("/quotations/send", 409, revisedBody([]));
  const outdatedHistory = await call(historyPath, 200);
  assert.equal(outdatedHistory.currentOffer, null);
  assert.equal(outdatedHistory.quotations[0].id, original.id);
  assert.equal(outdatedHistory.quotations[0].status, "outdated");
  await changeDayWorkflow(call, { kind: "confirm_day", eventDayId: day.id });
  const updateRequestId = randomUUID();
  const update = bookingQuotationSchema.parse(
    (await call("/quotations/send", 200, revisedBody(reviews, updateRequestId)))
      .quotation,
  );
  const updateDay = quotationDay(update, day.id);
  assert.equal(update.version, 2);
  assert.equal(update.totalAmountMinor, 800000);

  const audit = await pool.query(
    `select action, organizer_id, entity_id from audit_events
       where action = 'quotation.sent' and id = any($1::uuid[]) order by entity_id`,
    [[sendRequestId, updateRequestId]],
  );
  assert.deepEqual(
    audit.rows,
    [original.id, update.id].sort().map((id) => ({
      action: "quotation.sent",
      organizer_id: betaId,
      entity_id: id,
    })),
  );
  const quotePath = "/v1/organizer-operations/quotations";

  const review = (
    id: string,
    cookie: string,
    headers: Record<string, string>,
  ) => app.request(`${quotePath}/${id}`, { headers: { cookie, ...headers } });

  const current = review(update.id, betaAdmin, { "X-Organizer-Slug": "beta" });
  const updatedReview = await expectDeskResponse(current);
  assert.equal(
    (await current).headers.get("Cache-Control"),
    "private, no-store",
  );
  assert.equal(updatedReview.eventDayId, day.id);
  assert.equal(updatedReview.eventDate, day.date);
  assert.deepEqual(
    quotationDay<any>(updatedReview, day.id).items,
    updateDay.items,
  );
  const olderReview = await expectDeskResponse(
    review(original.id, betaAdmin, { "X-Organizer-Id": betaId }),
  );
  assert.equal(olderReview.amountMinor, 700000);
  await expectDeskResponse(
    review(original.id, alphaAdmin, { "X-Organizer-Id": alphaId }),
    404,
  );
  await expectDeskResponse(
    review(original.id, alphaAdmin, { "X-Organizer-Slug": "beta" }),
    403,
  );
  await expectDeskResponse(
    app.request(quotePath, { headers: { cookie: betaAdmin } }),
    403,
  );
  const membership = await pool.query(
    `insert into organizer_memberships (organizer_id, user_id, role)
     select $1, user_id, 'admin' from sessions where token_hash = $2 returning user_id`,
    [alphaId, hashSessionToken(betaAdmin.slice("em_session=".length))],
  );

  try {
    const list = async (organizerId: string) =>
      expectDeskResponse(
        app.request(quotePath, {
          headers: { cookie: betaAdmin, "X-Organizer-Id": organizerId },
        }),
      );

    assert.ok(
      (await list(betaId)).quotations.some(
        ({ id }: { id: string }) => id === update.id,
      ),
    );
    assert.ok(
      !(await list(alphaId)).quotations.some(
        ({ id }: { id: string }) => id === original.id,
      ),
    );
    await expectDeskResponse(
      review(original.id, betaAdmin, {
        "X-Organizer-Id": alphaId,
        "X-Organizer-Slug": "beta",
      }),
      403,
    );
  } finally {
    await pool.query(
      "delete from organizer_memberships where organizer_id = $1 and user_id = $2",
      [alphaId, membership.rows[0].user_id],
    );
  }

  const earlier = bookingQuotationSchema.parse(
    (await expectDeskResponse(request(`/quotations/${original.id}`, buyer)))
      .quotation,
  );
  assert.equal(earlier.status, "outdated");
  assert.deepEqual(quotationDay(earlier, day.id).items, originalDay.items);
  assert.equal(
    (await expectDeskResponse(request(`/quotations/${update.id}`, buyer)))
      .quotation.totalAmountMinor,
    800000,
  );
  await expectDeskResponse(request(`/quotations/${update.id}`, stranger), 404);
  const messages = await pool.query(
    "select quotation_id from messages where conversation_id = $1 and quotation_id is not null order by created_at",
    [conversationId],
  );
  assert.deepEqual(
    messages.rows.map(({ quotation_id }) => quotation_id),
    [original.id, update.id],
  );
});

test("mixed storefront quotations preserve package inclusions and can replace an archived catalog proposal", async () => {
  const {
    rows: [cover, thumbnail],
  } = await pool.query(
    `insert into media_assets (organizer_id, kind, source, storage_key, mime_type, byte_size)
     values ($1, 'image', 'upload', 'catalog/coordination-package.png', 'image/png', 100),
            ($1, 'image', 'upload', 'catalog/coordination-service.png', 'image/png', 100) returning id`,
    [betaId],
  );
  const service = await pool.query(
    "insert into services (organizer_id, name, slug, description, base_price_minor, thumbnail_media_id, published_at) values ($1, 'Beta Coordination', 'quote-coordination', 'Coordination', 120000, $2, now()) returning id",
    [betaId, thumbnail.id],
  );
  const serviceId = service.rows[0].id;
  const pkg = await pool.query(
    "insert into packages (organizer_id, name, slug, max_guests, price, duration_minutes, contents, thumbnail_media_id, published_at) values ($1, 'Coordination package', 'quote-coordination-package', 100, 10000, 180, $3::jsonb, $2, now()) returning id",
    [
      betaId,
      cover.id,
      JSON.stringify({
        inclusions: [],
        exclusions: [],
      }),
    ],
  );
  await pool.query(
    "insert into package_services (organizer_id,package_id,service_id) values ($1,$2,$3)",
    [betaId, pkg.rows[0].id, serviceId],
  );
  const venue = await pool.query(
    "insert into venues (organizer_id, name, slug, fixed_price_pesos, published_at) values ($1, 'Social hall', 'quote-social-hall', 1000, now()) returning id",
    [betaId],
  );

  const date = "2099-07-11";
  const siblingDate = "2099-07-12";
  const packageId: string = pkg.rows[0].id;
  const venueId: string = venue.rows[0].id;

  const intake = {
    ...submission(),
    requestedDays: [date, siblingDate].map((date) => ({
      date,
      startsAt: `${date}T02:00:00Z`,
      endsAt: `${date}T05:00:00Z`,
      guestCount: 40,
      packageId,
      venueId,
      services: [{ serviceId, requestedHours: 3 }],
    })),
  };

  const { inquiryId } = await expectDeskResponse(
    request(`/organizers/${betaId}/inquiries`, buyer, intake),
    201,
  );
  const call = inquiryCaller(inquiryId, betaId, betaAdmin);
  const { bookingRequest, catalogPreview } = await call("", 200);
  assert.deepEqual(catalogPreview, {
    packagePhotoUrl: `/v1/catalog-media/${cover.id}`,
    services: [
      {
        id: serviceId,
        name: "Beta Coordination",
        included: true,
        photoUrl: `/v1/catalog-media/${thumbnail.id}`,
      },
    ],
  });

  const days = bookingRequest.eventDays.map((day: unknown) =>
    bookingEventDaySchema.parse(day),
  ) as BookingEventDay[];

  const [first, sibling] = days;

  for (const day of days) {
    assert.equal(day.venueId, venueId);
    assert.equal(day.services[0]?.requestedHours, 3);
    assert.equal(day.services[0]?.included, true);
  }

  const originalInput = await currentQuoteInput(call, first.id);
  assert.deepEqual(
    originalInput.items.map(({ type }) => type),
    ["package", "venue"],
  );

  const firstQuote = await sendInquiryQuotation(call, inquiryId);
  assert.equal(firstQuote.totalAmountMinor, 2200000);
  assert.equal(firstQuote.days.length, 2);
  const firstSentDay = quotationDay(firstQuote, first.id);
  assert.equal(firstSentDay.totalAmountMinor, 1100000);
  assert.deepEqual(
    firstSentDay.items.map(({ type }) => type),
    ["package", "venue"],
  );

  const afterClear = inquiryWorkflowSchema.parse(
    await changeDayWorkflow(call, {
      kind: "save_day",
      eventDayId: first.id,
      day: {
        ...eventDayPlan(first),
        venueId: null,
        services: [],
        startsAt: `${date}T01:00:00Z`,
        endsAt: `${date}T10:00:00Z`,
      },
    }),
  );
  assert.equal(
    afterClear.days.find(({ id }) => id === first.id)?.services.length,
    0,
  );
  assert.deepEqual(
    afterClear.days.find(({ id }) => id === sibling.id),
    sibling,
  );
  const additionalDate = "2099-07-13";
  const expanded = inquiryWorkflowSchema.parse(
    await changeDayWorkflow(call, {
      kind: "save_day",
      eventDayId: null,
      day: {
        ...eventDayPlan(first),
        date: additionalDate,
        startsAt: null,
        endsAt: null,
        packageId: null,
        services: [],
      },
    }),
  );

  const additional = expanded.days.find(({ date }) => date === additionalDate)!;

  assert.equal(additional.venueId, venueId);
  assert.equal(additional.packageId, null);
  assert.deepEqual(additional.services, []);

  await currentQuoteInput(call, first.id, "Remove day venue and services");
  const reviews = await pendingReviews(firstSentDay.id);
  assert.ok(reviews.length > 0);
  const revised = await sendInquiryQuotation(call, inquiryId, {
    drafts: {
      [first.id]: { revisionReason: "Remove day venue and services" },
    },
  });
  const revisedFirst = quotationDay(revised, first.id);
  assert.equal(revisedFirst.totalAmountMinor, 1000000);
  assert.deepEqual(
    revisedFirst.items.map(({ type }) => type),
    ["package"],
  );
  const firstHistory = await call("/quotations", 200);

  const old = bookingQuotationSchema.parse(
    firstHistory.quotations.find(
      ({ id }: { id: string }) => id === firstQuote.id,
    ),
  );

  assert.equal(old.status, "outdated");
  assert.deepEqual(quotationDay(old, first.id).items, firstSentDay.items);
  assert.equal(firstHistory.currentOffer.id, revised.id);
  assert.equal(quotationDay(revised, sibling.id).totalAmountMinor, 1100000);

  await pool.query("update packages set archived_at = now() where id = $1", [
    packageId,
  ]);
  const archived = await call("", 200);
  assert.equal(archived.catalogPreview.packagePhotoUrl, null);
  const archivedBasis = quotationPreparationSchema.parse(
    (await call(`/quotations/prepare?eventDayId=${first.id}`, 200)).preparation,
  );
  assert.ok(
    archivedBasis.blockers.some((blocker) => blocker.includes("unavailable")),
  );
  await draftInquiryDay(call, first.id, {}, 409);
  await call("/quotations/send", 409, {
    requestId: randomUUID(),
    days: [
      {
        eventDayId: first.id,
        expectedDraftRevision: randomUUID(),
        expectedPendingReviewIds: [],
      },
    ],
    terms: null,
    expiryDays: null,
    downPayment: null,
  });
  const latest = inquiryWorkflowSchema.parse(await call("/workflow", 200));
  const { package: replacement } = await call("/custom-package", 200, {
    eventDayId: first.id,
    expectedBookingUpdatedAt: latest.bookingRevision,
    name: "Replacement proposal",
    maxGuests: 100,
    price: { kind: "fixed", currency: "PHP", amountMinor: 900000 },
  });
  assert.deepEqual(
    (
      await pool.query(
        "select organizer_id, published_at from packages where id = $1",
        [replacement.id],
      )
    ).rows,
    [{ organizer_id: betaId, published_at: null }],
  );
  const query = `/package?eventDayId=${first.id}`;
  const proposal = await call(query, 200);
  assert.equal(proposal.customPackage.id, replacement.id);
  assert.notEqual(proposal.package?.id, replacement.id);

  const workflowNow = inquiryWorkflowSchema.parse(await call("/workflow", 200));

  const freshDay = workflowNow.days.find(({ id }) => id === first.id)!;

  const freshSibling = workflowNow.days.find(({ id }) => id === sibling.id)!;

  await changeDayWorkflow(call, {
    kind: "save_day",
    eventDayId: first.id,
    day: { ...eventDayPlan(freshDay), packageId: replacement.id },
  });
  await changeDayWorkflow(call, {
    kind: "save_day",
    eventDayId: sibling.id,
    day: { ...eventDayPlan(freshSibling), packageId: replacement.id },
  });
  const next = await currentQuoteInput(
    call,
    first.id,
    "Replace archived catalog package",
  );
  assert.equal(next.items[0]?.packageId, replacement.id);
  assert.equal(next.currentOffer, null);
  const replaced = await sendInquiryQuotation(call, inquiryId, {
    drafts: {
      [first.id]: { revisionReason: "Replace archived catalog package" },
      [sibling.id]: { revisionReason: "Replace archived catalog package" },
    },
  });
  assert.equal(quotationDay(replaced, first.id).totalAmountMinor, 900000);
  assert.equal(
    (await call(`/package?eventDayId=${sibling.id}`, 200)).customPackage.id,
    replacement.id,
  );
});

test("an authorized admin can confirm despite an old owner-only rule, pinning one private handoff on retry", async () => {
  const organizer = randomUUID();
  const offerPackage = randomUUID();
  await pool.query(
    "insert into organizers(id,name,slug,published_at) values($1,'Confirmation Events','confirmation-events',now())",
    [organizer],
  );
  await pool.query(
    "insert into packages(id,organizer_id,name,slug,max_guests,price,published_at) values($1,$2,'Classic','classic',150,15000,now())",
    [offerPackage, organizer],
  );
  await pool.query(
    `insert into organizer_memberships(organizer_id,user_id,role,activated_at)
      select $1,user_id,role,activated_at from organizer_memberships where organizer_id=$2`,
    [organizer, alphaId],
  );
  await pool.query(
    `insert into organizer_memberships(organizer_id,user_id,role)
      select $1,user_id,'customer' from sessions where token_hash=any($2::text[])
      on conflict (organizer_id,user_id) do update set role=excluded.role,activated_at=null`,
    [
      organizer,
      [systemAdmin, platformAdmin].map((cookie) =>
        hashSessionToken(cookie.slice("em_session=".length)),
      ),
    ],
  );
  const dates = ["2099-07-08", "2099-07-09"];

  const { inquiryId, conversationId } = await expectDeskResponse(
    request(`/organizers/${organizer}/inquiries`, buyer, {
      ...submission(),
      requestedDays: dates.map((date) => ({
        date,
        guestCount: 80,
        packageId: offerPackage,
      })),
    }),
    201,
  );

  const path = `/v1/organizer-operations/inquiries/${inquiryId}`;
  const call = inquiryCaller(inquiryId, organizer, alphaAdmin);
  const manager = inquiryCaller(inquiryId, organizer, memberSystemAdmin);
  const initialWorkflow = inquiryWorkflowSchema.parse(
    await call("/workflow", 200),
  );
  const [sibling, originalDay] = initialWorkflow.days;
  const eventDayId = originalDay.id;
  const confirmationPath = "/confirmation";
  const initial = confirmationStateSchema.parse(
    await call(confirmationPath, 200),
  );
  assert.equal(initial.bookingRequestId, inquiryId);
  assert.equal(initial.readOnly, false);
  assert.equal(initial.canConfirm, false);
  assert.equal(initial.confirmed, null);
  assert.equal(initial.currentQuotation, null);
  assert.ok(initial.blockers.length > 0);

  await pool.query(
    `update organizers set confirmation_rule=jsonb_build_object(
      'authority','owner','evidencePrompt','Record the signed agreement reference',
      'revision',gen_random_uuid(),'updatedAt',now(),'updatedBy',m.user_id)
      from organizer_memberships m
      where organizers.id=$1 and m.organizer_id=organizers.id and m.role='owner'`,
    [organizer],
  );
  const times = [
    {
      startsAt: "2099-07-08T02:00:00.000Z",
      endsAt: "2099-07-08T05:00:00.000Z",
    },
    {
      startsAt: "2099-07-09T09:30:00.000Z",
      endsAt: "2099-07-09T16:30:00.000Z",
    },
  ];
  let bookingRevision = initialWorkflow.bookingRevision;

  for (const [index, day] of initialWorkflow.days.entries()) {
    const response = await expectDeskResponse(
      request(
        `/booking-requests/${inquiryId}/requested-days/${day.id}/times`,
        buyer,
        { ...times[index], expectedUpdatedAt: bookingRevision },
        "PATCH",
      ),
    );
    bookingRevision = response.bookingRequest.updatedAt;

    const readback = response.bookingRequest.eventDays.find(
      ({ id }: { id: string }) => id === day.id,
    );

    assert.equal(readback.startsAt, times[index]!.startsAt);
    assert.equal(readback.endsAt, times[index]!.endsAt);
  }

  const terms = "Includes linens. Venue rental excluded.";
  await currentQuoteInput(call, eventDayId);
  const first = await sendInquiryQuotation(call, inquiryId, { terms });
  const firstDayQuote = quotationDay(first, eventDayId);
  const firstConfirmation = { quotationId: first.id };
  assert.equal(firstDayQuote.totalAmountMinor, 1_500_000);
  assert.equal(
    (await manager(confirmationPath, 200)).currentQuotation.id,
    first.id,
  );
  await manager("/confirmation", 409, firstConfirmation);

  await pool.query("update packages set price = 18000 where id = $1", [
    offerPackage,
  ]);
  assert.equal(
    (await call(confirmationPath, 200)).currentQuotation.totalAmountMinor,
    first.totalAmountMinor,
  );
  assert.equal(
    (await currentQuoteInput(call, sibling.id)).items[0]?.fixedPriceMinor,
    1_800_000,
  );
  const plan = inquiryWorkflowSchema.parse(await call("/workflow", 200));

  const kept = plan.days.find(({ id }) => id === eventDayId)!;

  await changeDayWorkflow(call, {
    kind: "save_day",
    eventDayId,
    day: {
      ...eventDayPlan(kept),
      startsAt: "2099-07-09T10:30:00.000Z",
      guestCount: 100,
      setup: "2–3 pm",
    },
  });
  assert.equal((await call(confirmationPath, 200)).canConfirm, false);
  const draftInput = {
    ...(await currentQuoteInput(call, eventDayId, "Confirmed guest count")),
    reviewed: true,
    terms,
  };
  const { draft } = await call("/quotations/draft", 200, draftInput);
  await call("/quotations/draft", 409, draftInput);
  await inquiryCaller(inquiryId, organizer, buyer)(
    "/quotations/draft",
    403,
    draftInput,
  );
  assert.equal((await call(confirmationPath, 200)).currentQuotation, null);
  const readyDraft = await currentQuoteInput(
    call,
    eventDayId,
    "Confirmed guest count",
  );
  assert.equal(readyDraft.expectedDraftRevision, draft.revision);
  const reviews = await pendingReviews(firstDayQuote.id);
  assert.equal(reviews.length, 3);
  const second = await sendInquiryQuotation(call, inquiryId, {
    terms,
    drafts: {
      [eventDayId]: {
        terms,
        revisionReason: "Confirmed guest count",
      },
      [sibling.id]: { revisionReason: "Updated package price" },
    },
  });
  const secondDayQuote = quotationDay(second, eventDayId);
  assert.equal(second.version, 2);
  assert.equal(second.previousQuotationId, first.id);
  assert.equal(secondDayQuote.totalAmountMinor, 1_800_000);
  await expectDeskResponse(
    request(`/quotations/${second.id}/response`, buyer, {
      action: "accepted",
      message: null,
    }),
  );

  const consultation = inquiryWorkflowSchema.parse(
    await changeDayWorkflow(call, {
      kind: "schedule_consultation",
      type: "visit",
      date: "2099-07-03",
      time: "10:00",
      location: "Venue entrance",
    }),
  ).consultations[0]!;
  await changeDayWorkflow(call, {
    kind: "record_consultation_outcome",
    consultationId: consultation.id,
    decisions: "Review the loading bay.",
    nextAction: "Confirm venue access",
    dueOn: null,
  });
  assert.equal((await manager(confirmationPath, 200)).canConfirm, true);
  const confirmation = { quotationId: second.id };
  await manager("/confirmation", 409, firstConfirmation);
  await call("/confirmation", 400, { quotationId: second.id, eventDayId });

  const { SMALL_JSON_BODY_LIMIT_BYTES } =
    await import("../src/constants/http.js");
  const json = JSON.stringify(confirmation);
  const oversized = await app.request(path + "/confirmation", {
    method: "POST",
    headers: {
      cookie: alphaAdmin,
      "X-Organizer-Id": organizer,
      "Content-Type": "application/json",
    },
    body:
      json +
      " ".repeat(SMALL_JSON_BODY_LIMIT_BYTES + 1 - Buffer.byteLength(json)),
  });
  assert.equal(oversized.status, 413);
  const guest = await request("/guest/conversation", undefined, {
    organizerSlug: "confirmation-events",
  });
  assert.equal(guest.status, 200, await guest.clone().text());
  const guestCookie = guest.headers.get("set-cookie")?.split(";")[0];
  assert.ok(guestCookie);
  const inactiveOwner = await pool.query(
    "update organizer_memberships set activated_at=null where organizer_id=$1 and role='owner'",
    [organizer],
  );
  assert.equal(inactiveOwner.rowCount, 1);

  try {
    for (const { cookie, status, workspace } of [
      { cookie: buyer, status: 403, workspace: organizer },
      { cookie: systemAdmin, status: 404, workspace: organizer },
      { cookie: platformAdmin, status: 404, workspace: organizer },
      { cookie: alphaAdmin, status: 403, workspace: organizer },
      { cookie: betaAdmin, status: 404, workspace: betaId },
      { cookie: guestCookie, status: 401, workspace: organizer },
    ]) {
      const denied = inquiryCaller(inquiryId, workspace, cookie);
      await denied(confirmationPath, status);
      await denied("/confirmation", status, confirmation);
    }
  } finally {
    await pool.query(
      "update organizer_memberships set activated_at=now() where organizer_id=$1 and role='owner'",
      [organizer],
    );
  }

  const results = await Promise.all([
    manager("/confirmation", 200, confirmation),
    manager("/confirmation", 200, confirmation),
  ]);
  const pinned = confirmationStateSchema.parse(results[0]);
  assert.deepEqual(results[0].confirmed, results[1].confirmed);
  assert.equal(pinned.confirmed?.quotation.id, second.id);
  assert.equal(pinned.timeZone, "Asia/Manila");
  assert.equal(pinned.confirmed?.quotation.terms, terms);
  assert.deepEqual(pinned.confirmed?.tasks, [
    { action: "Confirm venue access", dueOn: null },
  ]);
  assert.deepEqual(await call(confirmationPath, 200), pinned);
  assert.equal(pinned.readOnly, true);
  assert.equal(pinned.canConfirm, false);
  assert.deepEqual(await call("/confirmation", 200, confirmation), pinned);
  await manager("/confirmation", 409, firstConfirmation);
  const siblings = inquiryWorkflowSchema.parse(
    await call("/workflow", 200),
  ).days;
  assert.ok(siblings.every(({ status }) => status === "scheduled"));
  assert.equal(
    (
      await pool.query(
        "select id from messages where conversation_id=$1 and inquiry_milestone='booking_confirmed'",
        [conversationId],
      )
    ).rowCount,
    1,
  );
  const { rows: briefs } = await pool.query(
    "select event_day_id, quotation_id, evidence from inquiry_event_briefs where booking_request_id=$1",
    [inquiryId],
  );
  assert.deepEqual(
    new Set(
      briefs.map(
        ({ event_day_id, quotation_id }) => `${event_day_id}:${quotation_id}`,
      ),
    ),
    new Set(second.days.map(({ eventDayId, id }) => `${eventDayId}:${id}`)),
  );
  assert.ok(briefs.every(({ evidence }) => evidence === null));
  const thread = await request(
    `/messages/conversations/${conversationId}`,
    buyer,
  );
  assert.equal(thread.status, 200);
  const visible = await thread.text();
  assert.match(visible, /Booking confirmed for quotation version 2/);
  assert.doesNotMatch(
    visible,
    /Confirm venue access|Record the signed agreement reference/,
  );
  const customerHistory = await expectDeskResponse(
    request(
      `/booking-requests/${inquiryId}/quotations?eventDayId=${eventDayId}`,
      buyer,
    ),
  );
  assert.deepEqual(
    customerHistory.quotations.map(
      (quotation: unknown) =>
        quotationDay(bookingQuotationSchema.parse(quotation), eventDayId).items,
    ),
    [secondDayQuote.items, firstDayQuote.items],
  );
  assert.doesNotMatch(
    JSON.stringify(customerHistory),
    /Confirm venue access|Record the signed agreement reference/,
  );
  assert.equal(
    (await call("", 200)).bookingRequest.salesMilestone,
    "booking_confirmed",
  );
  await call("/quotations/draft", 200, {
    ...(await currentQuoteInput(call, eventDayId, "After confirmation")),
    reviewed: true,
  });
});

function desk(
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

async function expectDeskResponse(
  response: Response | Promise<Response>,
  status = 200,
) {
  const result = await response;
  assert.equal(result.status, status, await result.clone().text());

  return status === 204 ? undefined : result.json();
}

async function submitDeskInquiry(
  organizerId = alphaId,
  customer = buyer,
  day?: Record<string, unknown>,
) {
  return expectDeskResponse(
    request(`/organizers/${organizerId}/inquiries`, customer, {
      ...submission(),
      notes: "Inquiry desk test",
      requestedDays: [
        day ?? {
          date: "2099-07-08",
          guestCount: 55,
          packageId: organizerId === alphaId ? alphaPackageId : betaPackageId,
        },
      ],
    }),
    201,
  ) as Promise<{ inquiryId: string; conversationId: string }>;
}

test("inbox attention follows the last observed customer message across staff routes and retries", async () => {
  await pool.query(
    "update organizers set slug = 'alpha', published_at = now() where id = $1",
    [alphaId],
  );
  await pool.query("update packages set archived_at = null where id = $1", [
    alphaPackageId,
  ]);
  const { inquiryId, conversationId } = await submitDeskInquiry();
  const path = `/inquiries/${inquiryId}`;
  const send = `/conversations/${conversationId}/messages`;

  const attention = async () =>
    (await expectDeskResponse(desk(path))).attention;

  const initial = await attention();
  assert.equal(initial.isNew, true);
  assert.equal(initial.needsReply, true);
  assert.ok(initial.lastCustomerMessageId);
  assert.equal((await desk(path, undefined, betaId, betaAdmin)).status, 404);
  assert.equal((await desk(path, undefined, alphaId, stranger)).status, 403);
  await expectDeskResponse(desk(`/conversations/${conversationId}`));
  assert.deepEqual(
    await attention(),
    initial,
    "reading the thread must not change attention",
  );

  const page = await expectDeskResponse(desk("/inquiries?filter=new&limit=1"));
  assert.equal(page.bookingRequests[0].id, inquiryId);
  assert.equal(page.bookingRequests[0].attention.isNew, true);
  assert.ok(page.counts.all_open >= page.counts.needs_reply);
  assert.ok(page.counts.needs_reply >= page.counts.new);
  assert.deepEqual(Object.keys(page.counts).sort(), [
    "all_open",
    "follow_up_due",
    "history",
    "needs_reply",
    "new",
    "waiting",
  ]);
  assert.ok(page.nextCursor);
  const pageTwo = await expectDeskResponse(
    desk(`/inquiries?filter=new&limit=1&cursor=${page.nextCursor}`),
  );
  assert.notEqual(pageTwo.bookingRequests[0].id, inquiryId);
  assert.deepEqual(pageTwo.counts, page.counts);
  await expectDeskResponse(
    desk(`/inquiries?filter=history&cursor=${page.nextCursor}`),
    400,
  );

  const actor = (
    await pool.query(
      "select id from users where email = 'Alpha-admin@example.test'",
    )
  ).rows[0].id;
  const { postInquiryMilestone } =
    await import("../src/data/messages/post-inquiry-milestone.js");
  await db.transaction().execute(async (trx) => {
    await trx
      .selectFrom("booking_requests")
      .where("id", "=", inquiryId)
      .select("id")
      .forUpdate()
      .executeTakeFirstOrThrow();
    await postInquiryMilestone(trx, {
      organizerId: alphaId,
      bookingId: inquiryId,
      actorId: actor,
      kind: "consultation_scheduled",
      body: "Consultation scheduled",
    });
  });
  assert.deepEqual(await attention(), {
    ...initial,
    latestMessage: "Consultation scheduled",
  });
  const updatedThread = await expectDeskResponse(
    desk(`/conversations/${conversationId}`),
  );
  assert.equal(updatedThread.messages.at(-1).inquiryMilestone, true);
  assert.equal(updatedThread.messages.at(-1).body, "Consultation scheduled");

  const question = {
    requestId: randomUUID(),
    body: "What guest count should we plan for?",
    answeredCustomerMessageId: initial.lastCustomerMessageId,
    waitForReply: true,
  };
  const replies = await Promise.all([
    desk(send, question),
    desk(send, question),
  ]);

  for (const reply of replies)
    assert.equal(reply.status, 201, await reply.clone().text());

  const sentQuestion = await replies[0]!.json();
  assert.equal(sentQuestion.message.inquiryMilestone, undefined);
  assert.deepEqual(sentQuestion, await replies[1]!.json());
  assert.equal((await attention()).waitingMessageId, question.requestId);
  assert.equal((await attention()).needsReply, false);
  const brochure = {
    requestId: randomUUID(),
    body: "Here is more about the venue.",
  };
  const legacyReply = `/organizer-workspaces/alpha/conversations/${conversationId}/messages`;
  await expectDeskResponse(request(legacyReply, alphaAdmin, brochure), 201);
  assert.equal((await attention()).waitingMessageId, question.requestId);
  await expectDeskResponse(
    desk(send, { ...question, waitForReply: false }),
    409,
  );

  const replacement = {
    ...question,
    requestId: randomUUID(),
    body: "Can you confirm that count?",
  };
  await expectDeskResponse(request(legacyReply, alphaAdmin, replacement), 201);
  await expectDeskResponse(
    desk(`${path}/clear-wait`, { waitingMessageId: question.requestId }),
    409,
  );
  assert.equal((await attention()).waitingMessageId, replacement.requestId);
  await expectDeskResponse(
    desk(`${path}/clear-wait`, { waitingMessageId: replacement.requestId }),
    204,
  );
  await expectDeskResponse(
    desk(`${path}/clear-wait`, { waitingMessageId: replacement.requestId }),
    204,
  );
  assert.equal((await attention()).waitingMessageId, null);
  const noAttention = await expectDeskResponse(desk("/inquiries"));
  assert.ok(
    noAttention.bookingRequests.some(
      ({ id }: { id: string }) => id === inquiryId,
    ),
  );

  await expectDeskResponse(
    desk(send, { ...question, requestId: randomUUID() }),
    201,
  );
  await pool.query(
    "insert into inquiry_workflows (booking_request_id, organizer_id, follow_up_action, follow_up_due_on, follow_up_time_zone) values ($1, $2, 'Call venue', '2000-01-01', 'Asia/Manila')",
    [inquiryId, alphaId],
  );
  const due = await expectDeskResponse(desk("/inquiries?filter=follow_up_due"));
  assert.ok(
    due.bookingRequests.some(({ id }: { id: string }) => id === inquiryId),
  );
  assert.ok(due.counts.waiting > 0);
  const next = {
    conversationId,
    requestId: randomUUID(),
    body: "Seventy guests.",
  };
  await expectDeskResponse(
    request("/messages/conversation/messages", buyer, next),
    201,
  );
  await expectDeskResponse(desk(send, question), 201);
  await expectDeskResponse(
    desk(send, { ...question, requestId: randomUUID() }),
    201,
  );
  await expectDeskResponse(
    request(legacyReply, alphaAdmin, { ...question, requestId: randomUUID() }),
    201,
  );
  await expectDeskResponse(
    request(legacyReply, alphaAdmin, { ...brochure, requestId: randomUUID() }),
    201,
  );
  const stale = await attention();
  assert.equal(stale.lastCustomerMessageId, next.requestId);
  assert.equal(stale.needsReply, true);
  assert.equal(stale.isNew, false);
  assert.equal(stale.waitingMessageId, null);
  assert.equal(stale.followUpDue, true);
  assert.equal(stale.nextAction, "Call venue");
  const wrongAnchor = {
    ...question,
    requestId: randomUUID(),
    answeredCustomerMessageId: randomUUID(),
  };
  await expectDeskResponse(desk(send, wrongAnchor), 409);
  assert.equal(
    (
      await pool.query("select id from messages where id = $1", [
        wrongAnchor.requestId,
      ])
    ).rowCount,
    0,
  );

  await expectDeskResponse(
    request(legacyReply, alphaAdmin, {
      ...brochure,
      requestId: randomUUID(),
      answeredCustomerMessageId: next.requestId,
    }),
    201,
  );
  assert.equal((await attention()).needsReply, false);

  const history = await submitDeskInquiry();
  await pool.query(
    "update booking_requests set status = 'cancelled' where id = $1",
    [history.inquiryId],
  );
  assert.equal(
    (await expectDeskResponse(desk(`/inquiries/${history.inquiryId}`)))
      .attention.closed,
    true,
  );
  assert.ok(
    (
      await expectDeskResponse(desk("/inquiries?filter=history"))
    ).bookingRequests.some(
      ({ id }: { id: string }) => id === history.inquiryId,
    ),
  );
  const call = inquiryCaller(inquiryId, alphaId, alphaAdmin);
  const plan = inquiryWorkflowSchema.parse(await call("/workflow", 200));
  const day = plan.days[0]!;
  const {
    rows: [venue],
  } = await pool.query(
    `insert into venues (organizer_id, name, slug, fixed_price_pesos, published_at)
     values ($1, 'Attention venue', 'attention-venue', 1500, now()) returning id`,
    [alphaId],
  );

  await changeDayWorkflow(call, {
    kind: "save_day",
    eventDayId: day.id,
    day: {
      ...eventDayPlan(day),
      // This package has no per-guest price, so keep to its included guests.
      guestCount: day.packageMaxGuests,
      venueId: venue.id,
      startsAt: `${day.date}T02:00:00Z`,
      endsAt: `${day.date}T05:00:00Z`,
    },
  });

  const quote = await sendInquiryQuotation(call, inquiryId);
  await expectDeskResponse(
    request(`/quotations/${quote.id}/response`, buyer, {
      action: "accepted",
      message: null,
    }),
  );
  await call("/confirmation", 200, {
    quotationId: quote.id,
  });
  await expectDeskResponse(
    request("/messages/conversation/messages", buyer, {
      ...next,
      requestId: randomUUID(),
    }),
    201,
  );
  const confirmed = await attention();
  assert.equal(confirmed.confirmed, true);
  assert.equal(confirmed.needsReply, false);
  assert.equal(confirmed.followUpDue, false);
});

test("catalog shares check tenant and publication, keep snapshots, and report withdrawal", async (t) => {
  const { inquiryId, conversationId } = await submitDeskInquiry(
    alphaId,
    catalogCustomer,
    {
      date: "2099-07-08",
      guestCount: 55,
      services: [{ serviceId: alphaServiceId }],
    },
  );
  const path = `/inquiries/${inquiryId}`;
  const send = `/conversations/${conversationId}/messages`;
  const { attention } = await expectDeskResponse(desk(path));
  const {
    rows: [draft],
  } = await pool.query(
    "insert into packages (organizer_id, name, slug, max_guests, price, published_at, package_type, custom_for_booking_request_id) values ($1, 'Draft package', 'desk-draft', 50, 10000, null, 'custom', $2) returning id",
    [alphaId, inquiryId],
  );
  const {
    rows: [venue],
  } = await pool.query(
    "insert into venues (organizer_id, name, slug, description, published_at) values ($1, 'Hall', 'desk-hall', 'A covered space', now()) returning id",
    [alphaId],
  );
  const {
    rows: [duplicate],
  } = await pool.query(
    "insert into packages (organizer_id, name, slug, max_guests, price) values ($1, 'Garden Wedding Alternative', 'desk-garden-wedding', 50, 10000) returning id",
    [alphaId],
  );

  const { Image } = await import("imagescript");
  const bytes = Buffer.from(await new Image(1, 1).fill(0xff0000ff).encodePNG());
  const {
    rows: [photo],
  } = await pool.query(
    "insert into media_assets (organizer_id, kind, source, storage_key, mime_type, byte_size) values ($1, 'image', 'upload', 'catalog/inquiry-thumb.png', 'image/png', $2) returning id",
    [alphaId, bytes.length],
  );
  const {
    rows: [service],
  } = await pool.query(
    "insert into services (organizer_id, name, slug, description, base_price_minor, archived_at, thumbnail_media_id) values ($1, 'Desk Styling', 'desk-styling', 'Styling reference', 100000, now(), $2) returning id",
    [alphaId, photo.id],
  );
  const mediaPath = `/catalog-media/${photo.id}`;
  const servicePicker = `${path}/catalog?kind=service&q=Desk%20Styling`;
  assert.deepEqual((await expectDeskResponse(desk(servicePicker))).items, []);
  await expectDeskResponse(request(mediaPath), 404);
  await pool.query("update services set archived_at = null where id = $1", [
    service.id,
  ]);
  const servicePreview = (await expectDeskResponse(desk(servicePicker)))
    .items[0];
  assert.equal(servicePreview.photoUrl, "/v1" + mediaPath);
  assert.equal(servicePreview.summary, "Styling reference");

  setTestConfig(r2Fixture);

  const reads = t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL) => {
      assert.ok(input instanceof Request);
      assert.equal(input.method, "GET");
      assert.equal(
        input.url,
        `${r2Fixture.S3_API_URL}/test/catalog/inquiry-thumb.png`,
      );

      return new Response(bytes);
    },
  );

  const previewPhoto = await app.request(servicePreview.photoUrl);
  assert.equal(previewPhoto.status, 200);
  assert.deepEqual(Buffer.from(await previewPhoto.arrayBuffer()), bytes);

  const url = `${path}/catalog?kind=package&q=Garden%20Wedding&limit=1`;
  const page1 = await expectDeskResponse(desk(url));
  const page2 = await expectDeskResponse(
    desk(url + `&cursor=${page1.nextCursor}`),
  );
  assert.deepEqual(
    new Set(
      [...page1.items, ...page2.items].map(({ id }: { id: string }) => id),
    ),
    new Set([alphaPackageId, duplicate.id]),
  );
  assert.equal(page2.nextCursor, null);
  assert.equal(
    page1.items[0].organizerName,
    (await expectDeskResponse(desk(path))).bookingRequest.organizerName,
  );
  await expectDeskResponse(
    desk(`${path}/catalog?kind=service&cursor=${page1.nextCursor}`),
    400,
  );
  await expectDeskResponse(desk(url, undefined, betaId, betaAdmin), 404);
  assert.deepEqual(
    (await expectDeskResponse(desk(`${path}/catalog?kind=package&q=Draft`)))
      .items,
    [],
  );
  assert.deepEqual(
    (
      await expectDeskResponse(desk(`${path}/catalog?kind=venue&q=covered`))
    ).items.map(({ id }: { id: string }) => id),
    [venue.id],
  );

  const reply = {
    requestId: randomUUID(),
    answeredCustomerMessageId: attention.lastCustomerMessageId,
    catalogItem: { kind: "package", id: betaPackageId },
    waitForReply: true,
  };
  await expectDeskResponse(desk(send, reply), 409);
  await expectDeskResponse(
    desk(send, { ...reply, catalogItem: { kind: "package", id: draft.id } }),
    409,
  );
  assert.deepEqual((await expectDeskResponse(desk(path))).attention, attention);
  const sameName = await expectDeskResponse(
    desk(send, {
      ...reply,
      requestId: randomUUID(),
      waitForReply: false,
      catalogItem: { kind: "package", id: alphaPackageId },
    }),
    201,
  );
  assert.equal(sameName.message.sharedCatalog.name, "Garden Wedding");
  assert.equal(sameName.message.sharedCatalog.id, alphaPackageId);
  assert.equal(
    sameName.message.sharedCatalog.url,
    "/o/alpha/packages/celebration",
  );
  assert.equal(
    (
      await expectDeskResponse(
        request("/organizers/alpha/catalog/packages/celebration"),
      )
    ).id,
    alphaPackageId,
  );

  const accepted = {
    ...reply,
    catalogItem: { kind: "package", id: duplicate.id },
  };
  const packageMessage = (await expectDeskResponse(desk(send, accepted), 201))
    .message;
  assert.equal(packageMessage.sharedCatalog.name, "Garden Wedding Alternative");
  assert.equal(packageMessage.sharedCatalog.withdrawn, false);
  assert.equal(
    packageMessage.sharedCatalog.url,
    "/o/alpha/packages/desk-garden-wedding",
  );
  assert.equal(
    (await expectDeskResponse(desk(path))).attention.waitingMessageId,
    reply.requestId,
  );
  await expectDeskResponse(
    desk(send, {
      ...accepted,
      catalogItem: { kind: "package", id: alphaPackageId },
    }),
    409,
  );

  const serviceMessageId = randomUUID();

  for (const [kind, id, slug] of [
    ["service", service.id, "desk-styling"],
    ["venue", venue.id, "desk-hall"],
  ]) {
    const sent = await expectDeskResponse(
      desk(send, {
        ...accepted,
        requestId: kind === "service" ? serviceMessageId : randomUUID(),
        waitForReply: false,
        catalogItem: { kind, id },
        body: "Another option",
      }),
      201,
    );
    assert.equal(sent.message.sharedCatalog.kind, kind);
    assert.equal(sent.message.sharedCatalog.url, `/o/alpha/${kind}s/${slug}`);

    assert.equal(
      (
        await expectDeskResponse(
          request(`/organizers/alpha/catalog/${kind}s/${slug}`),
        )
      ).id,
      id,
    );

    if (kind === "service")
      assert.deepEqual(sent.message.sharedCatalog, {
        ...servicePreview,
        photoUrl: `${servicePreview.photoUrl}/messages/${serviceMessageId}`,
        url: "/o/alpha/services/desk-styling",
        withdrawn: false,
      });
  }

  await pool.query(
    "update packages set name = 'New name', archived_at = now() where id = $1",
    [duplicate.id],
  );
  const retry = (await expectDeskResponse(desk(send, accepted), 201)).message;
  assert.deepEqual(retry.sharedCatalog, {
    ...packageMessage.sharedCatalog,
    url: null,
    withdrawn: true,
  });
  const customerPath = `/messages/conversations/${conversationId}`;
  // Historical snapshots contain only the picker fields. Resolve their current
  // destination without rewriting the snapshot or switching its original image.
  assert.deepEqual(
    (
      await pool.query("select shared_catalog from messages where id = $1", [
        serviceMessageId,
      ])
    ).rows[0].shared_catalog,
    servicePreview,
  );
  await pool.query(
    "update services set slug = 'renamed-styling', thumbnail_media_id = null where id = $1",
    [service.id],
  );
  const live = await expectDeskResponse(request(customerPath, catalogCustomer));

  const activeCard = live.messages.find(
    (m: { id: string }) => m.id === serviceMessageId,
  ).sharedCatalog;

  assert.equal(activeCard.url, "/o/alpha/services/renamed-styling");
  assert.equal(activeCard.withdrawn, false);

  await pool.query("update services set archived_at = now() where id = $1", [
    service.id,
  ]);
  const { cleanupCatalogMediaService } =
    await import("../src/services/catalog-media/cleanup-catalog-media.js");
  await cleanupCatalogMediaService(db, [photo.id]);
  await expectDeskResponse(request(mediaPath), 404);
  await expectDeskResponse(request(mediaPath, catalogCustomer), 404);
  const thread = await expectDeskResponse(
    request(customerPath, catalogCustomer),
  );
  assert.equal(
    thread.messages.filter(
      (message: { id: string }) => message.id === reply.requestId,
    ).length,
    1,
  );
  assert.deepEqual(
    thread.messages.find(
      (message: { id: string }) => message.id === reply.requestId,
    ).sharedCatalog,
    retry.sharedCatalog,
  );

  const withdrawn = thread.messages.find(
    (m: { id: string }) => m.id === serviceMessageId,
  ).sharedCatalog;

  assert.deepEqual(withdrawn, { ...activeCard, withdrawn: true, url: null });

  for (const cookie of [catalogCustomer, alphaAdmin]) {
    const photo = await app.request(withdrawn.photoUrl, {
      headers: { cookie },
    });
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get("Content-Type"), "image/png");
    assert.equal(photo.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(Buffer.from(await photo.arrayBuffer()), bytes);
  }

  const allowedReads = reads.mock.callCount();
  assert.equal(allowedReads, 3);
  await submitDeskInquiry(alphaId, stranger);

  for (const cookie of [undefined, stranger, betaAdmin, systemAdmin]) {
    assert.equal(
      (
        await app.request(withdrawn.photoUrl, {
          headers: cookie ? { cookie } : {},
        })
      ).status,
      404,
    );
  }

  assert.equal(
    (
      await app.request(
        `${servicePreview.photoUrl}/messages/${reply.requestId}`,
        { headers: { cookie: catalogCustomer } },
      )
    ).status,
    404,
  );
  assert.equal(reads.mock.callCount(), allowedReads);
  await expectDeskResponse(request(customerPath, stranger), 404);
  assert.equal(
    (await expectDeskResponse(desk(path))).bookingRequest.eventDays[0]
      .packageId,
    null,
  );
});

test("photo-only customer reply reopens a closed inquiry and stays private", async () => {
  const { inquiryId, conversationId } = await submitDeskInquiry(betaId);
  const path = `/inquiries/${inquiryId}`;

  const detail = () =>
    expectDeskResponse(desk(path, undefined, betaId, betaAdmin));

  const initial = (await detail()).attention;
  const question = {
    requestId: randomUUID(),
    body: "Do you have a reference photo?",
    answeredCustomerMessageId: initial.lastCustomerMessageId,
    waitForReply: true,
  };
  await expectDeskResponse(
    desk(
      `/conversations/${conversationId}/messages`,
      question,
      betaId,
      betaAdmin,
    ),
    201,
  );
  await pool.query(
    "insert into inquiry_workflows (booking_request_id, organizer_id, closed_at, follow_up_action, follow_up_due_on, follow_up_time_zone) values ($1, $2, now(), 'Call venue', '2000-01-01', 'Asia/Manila')",
    [inquiryId, betaId],
  );
  assert.equal((await detail()).attention.closed, true);

  setTestConfig(r2Fixture);

  const fetch = globalThis.fetch;
  const objects = new Map<string, ArrayBuffer>();
  let storageUnavailable = true;
  globalThis.fetch = async (input) => {
    assert.ok(input instanceof Request);
    assert.equal(new URL(input.url).origin, r2Fixture.S3_API_URL);
    const key = new URL(input.url).pathname;

    if (input.method === "PUT") {
      if (storageUnavailable) return new Response(null, { status: 503 });

      objects.set(key, await input.arrayBuffer());

      return new Response(null, { status: 200 });
    }

    if (input.method === "DELETE") {
      objects.delete(key);

      return new Response(null, { status: 204 });
    }

    return new Response(objects.get(key), {
      status: objects.has(key) ? 200 : 404,
    });
  };

  try {
    const { Image } = await import("imagescript");
    const bytes = Buffer.from(
      await new Image(1, 1).fill(0x0000ffff).encodePNG(),
    );
    const messageId = randomUUID();

    const send = (cookie: string, payload = bytes) => {
      const data = new FormData();
      data.append("conversationId", conversationId);
      data.append("requestId", messageId);
      data.append(
        "images",
        new File([payload], "reference.png", { type: "image/png" }),
      );

      return app.request("/v1/messages/conversation/messages", {
        method: "POST",
        headers: { cookie },
        body: data,
      });
    };

    await expectDeskResponse(send(stranger), 404);
    assert.equal((await send(buyer)).status, 502);
    assert.equal((await detail()).attention.closed, true);
    assert.equal(objects.size, 0);
    storageUnavailable = false;
    assert.equal((await send(buyer, bytes.subarray(0, 12))).status, 400);
    const result = await expectDeskResponse(send(buyer), 201);
    assert.equal(result.assistantMessage, null);
    assert.equal(result.message.body, "");
    assert.equal(result.message.processing, null);
    const imageUrl = result.message.images[0].url;

    const image = (cookie?: string) =>
      app.request(imageUrl, { headers: cookie ? { cookie } : {} });

    for (const cookie of [buyer, betaAdmin]) {
      const allowed = await image(cookie);
      assert.equal(allowed.status, 200);
      assert.equal(allowed.headers.get("Cache-Control"), "private, no-store");
      assert.deepEqual(Buffer.from(await allowed.arrayBuffer()), bytes);
    }

    for (const cookie of [undefined, alphaAdmin, stranger])
      assert.equal((await image(cookie)).status, 404);

    const {
      rows: [member],
    } = await pool.query(
      "insert into organizer_memberships (organizer_id, user_id, role) select $1, id, 'customer' from users where email = 'Stranger@example.test' returning user_id",
      [betaId],
    );

    try {
      assert.equal((await image(stranger)).status, 200);
    } finally {
      await pool.query(
        "delete from organizer_memberships where organizer_id = $1 and user_id = $2",
        [betaId, member.user_id],
      );
    }

    const reopened = (await detail()).attention;
    assert.equal(reopened.closed, false);
    assert.equal(reopened.isNew, false);
    assert.equal(reopened.needsReply, true);
    assert.equal(reopened.waitingMessageId, null);
    assert.equal(reopened.lastCustomerMessageId, messageId);
    assert.equal(reopened.latestMessage, "Photo");
    assert.equal(reopened.followUpDue, true);
    assert.equal(reopened.nextAction, "Call venue");
    const saved = await pool.query(
      "select closed_at, follow_up_time_zone from inquiry_workflows where booking_request_id = $1",
      [inquiryId],
    );
    assert.deepEqual(saved.rows, [
      { closed_at: null, follow_up_time_zone: "Asia/Manila" },
    ]);

    await pool.query(
      "update inquiry_workflows set closed_at = now() where booking_request_id = $1",
      [inquiryId],
    );
    assert.equal(
      (await expectDeskResponse(send(buyer), 201)).message.id,
      messageId,
    );
    assert.equal((await detail()).attention.closed, true);
    assert.equal(objects.size, 1);
  } finally {
    globalThis.fetch = fetch;
  }
});

test("Messages inquiry promotes the reviewed draft in place and safely replays the receipt", async () => {
  const { id: customerId } = await (
    await request("/me", catalogCustomer)
  ).json();
  const organizerId = randomUUID();
  await pool.query(
    "insert into organizers (id, slug, name, published_at) values ($1, 'message-events', 'Message Events', now())",
    [organizerId],
  );
  const { id: adminId } = await (await request("/me", betaAdmin)).json();
  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role, activated_at) values ($1, $2, 'admin', null)",
    [organizerId, adminId],
  );

  const {
    rows: [draft],
  } = await pool.query(
    `insert into booking_requests
       (organizer_id, customer_id, event_type, submitted_at)
       values ($1, $2, 'Old draft event', null)
       returning id`,
    [organizerId, customerId],
  );
  const {
    rows: [draftDay],
  } = await pool.query(
    `insert into event_days (booking_request_id, event_date, guest_count, notes)
     values ($1, '2099-07-08', 55, 'Earlier draft day request') returning id`,
    [draft.id],
  );
  const {
    rows: [thread, otherThread],
  } = await pool.query(
    `insert into conversations (organizer_id, customer_id, booking_request_id, updated_at)
       values ($1, $2, $3, '2025-01-01'), ($1, $2, null, '2025-01-01')
       returning id`,
    [organizerId, customerId, draft.id],
  );
  const {
    rows: [earlier],
  } = await pool.query(
    `insert into messages (conversation_id, sender_id, body, created_at)
       values ($1, $2, 'Earlier chat message', '2025-01-01') returning id`,
    [thread.id, customerId],
  );
  const {
    rows: [venue],
  } = await pool.query(
    `insert into venues (organizer_id, name, slug, published_at)
       values ($1, 'Garden Room', 'garden-room', now()) returning id`,
    [organizerId],
  );
  const { rows: services } = await pool.query(
    `insert into services (organizer_id, name, slug, description, published_at)
       values ($1, 'Music', 'music', 'Music', now()), ($1, 'Styling', 'styling', 'Styling', now())
       returning id, name`,
    [organizerId],
  );
  const inbox = await (
    await request("/messages/conversations", catalogCustomer)
  ).json();

  const summary = inbox.conversations.find(
    ({ id }: { id: string }) => id === thread.id,
  );

  const { conversation } = await (
    await request(`/messages/conversations/${thread.id}`, catalogCustomer)
  ).json();

  for (const item of [summary, conversation]) {
    assert.equal(item.organizerId, organizerId);
    assert.equal(item.organizerSlug, "message-events");
    assert.equal(item.bookingRequestId, null);
  }

  const catalog = await (
    await request(`/organizers/${conversation.organizerSlug}/catalog`)
  ).json();
  assert.equal(catalog.organizer.id, conversation.organizerId);
  const path = `/organizers/${conversation.organizerId}/inquiries`;
  const plannedDay = {
    eventDayId: draftDay.id,
    date: "2099-07-09",
    guestCount: 55,
    venueId: venue.id,
    notes: "Keep the ramp clear",
    services: [
      { serviceId: services[0].id, requestedHours: 2, notes: "Evening" },
      { serviceId: services[1].id },
    ],
  };
  const input = {
    ...submission(),
    conversationId: conversation.id,
    requestedDays: [plannedDay],
  };

  assert.equal((await request(path, stranger, input)).status, 409);
  assert.equal(
    (await request(`/organizers/${betaId}/inquiries`, catalogCustomer, input))
      .status,
    409,
  );
  assert.equal(
    (
      await request(path, catalogCustomer, {
        ...input,
        requestedDays: [{ ...plannedDay, packageId: betaPackageId }],
      })
    ).status,
    404,
  );
  await pool.query("update venues set published_at = null where id = $1", [
    venue.id,
  ]);
  const unavailable = await request(path, catalogCustomer, input);

  assert.equal(unavailable.status, 404);
  const listingError = await unavailable.json();

  assert.equal(listingError.code, "listing_unavailable");
  assert.equal(listingError.resourceId, venue.id);
  await pool.query("update venues set published_at = now() where id = $1", [
    venue.id,
  ]);
  await pool.query(
    `update conversations set ai_handoff = '{"visibility":"customer_only"}' where id = $1`,
    [otherThread.id],
  );
  assert.equal(
    (
      await request(path, catalogCustomer, {
        ...input,
        conversationId: otherThread.id,
      })
    ).status,
    409,
  );

  await pool.query(`
    create function fail_messages_inquiry() returns trigger language plpgsql as $$
    begin
      raise exception 'fixture rejects inquiry message';
    end $$;
    create trigger fail_messages_inquiry before insert on messages
      for each row execute function fail_messages_inquiry();
  `);

  try {
    assert.equal((await request(path, catalogCustomer, input)).status, 500);
    const saved = await pool.query(
      "select event_type, submission_key, submitted_at from booking_requests where id = $1",
      [draft.id],
    );
    assert.deepEqual(
      (
        await pool.query(
          "select id, event_date::text as date, notes from event_days where booking_request_id=$1",
          [draft.id],
        )
      ).rows,
      [
        {
          id: draftDay.id,
          date: "2099-07-08",
          notes: "Earlier draft day request",
        },
      ],
    );
    assert.deepEqual(saved.rows, [
      {
        event_type: "Old draft event",
        submission_key: null,
        submitted_at: null,
      },
    ]);
  } finally {
    await pool.query(
      "drop trigger fail_messages_inquiry on messages; drop function fail_messages_inquiry()",
    );
  }

  const result = await request(path, catalogCustomer, input);
  assert.equal(result.status, 201, await result.clone().text());
  const receipt = await result.json();
  assert.deepEqual(receipt, {
    inquiryId: draft.id,
    conversationId: thread.id,
  });

  const customerThread = await (
    await request(`/messages/conversations/${thread.id}`, catalogCustomer)
  ).json();
  assert.equal(customerThread.conversation.bookingRequestId, draft.id);
  assert.equal(customerThread.messages.length, 2);
  assert.equal(customerThread.messages[0].id, earlier.id);
  assert.ok(
    new Date(customerThread.conversation.updatedAt) > new Date("2025-01-01"),
  );

  const events = await (
    await request("/booking-requests/mine", catalogCustomer)
  ).json();

  const saved = events.bookingRequests.find(
    ({ id }: { id: string }) => id === draft.id,
  );

  assert.equal(saved.status, "under_review");
  assert.equal(saved.eventType, input.eventType);
  const day = bookingEventDaySchema.parse(saved.eventDays[0]);
  assert.equal(day.id, draftDay.id);
  assert.equal(day.date, plannedDay.date);
  assert.equal(day.venueId, venue.id);
  assert.equal(day.notes, null);
  assert.deepEqual(
    new Map(
      day.services.map(({ serviceId, requestedHours, notes }) => [
        serviceId,
        { requestedHours, notes },
      ]),
    ),
    new Map(
      plannedDay.services.map(({ serviceId, requestedHours }) => [
        serviceId,
        { requestedHours: requestedHours ?? null, notes: null },
      ]),
    ),
  );
  const desk = await app.request(
    `/v1/organizer-operations/inquiries/${draft.id}`,
    {
      headers: { cookie: betaAdmin, "X-Organizer-Id": organizerId },
    },
  );
  assert.equal(desk.status, 200);
  const managed = (await desk.json()).bookingRequest;
  assert.deepEqual(managed.inquiryDetails, saved.inquiryDetails);
  assert.equal(managed.eventDays[0].notes, plannedDay.notes);
  assert.equal(
    managed.eventDays[0].services.find(
      ({ serviceId }: { serviceId: string }) => serviceId === services[0].id,
    ).notes,
    "Evening",
  );
  assert.equal(
    (
      await request(
        `/organizer-workspaces/alpha/conversations/${thread.id}`,
        alphaAdmin,
      )
    ).status,
    404,
  );

  await pool.query("update venues set published_at = null where id = $1", [
    venue.id,
  ]);
  const retry = await request(path, catalogCustomer, input);
  assert.equal(retry.status, 201);
  assert.deepEqual(await retry.json(), receipt);
  assert.equal(
    (
      await request(path, catalogCustomer, {
        ...input,
        submissionKey: randomUUID(),
      })
    ).status,
    409,
  );
  await pool.query("update conversations set ai_handoff = null where id = $1", [
    otherThread.id,
  ]);
  assert.equal(
    (
      await request(path, catalogCustomer, {
        ...input,
        conversationId: otherThread.id,
      })
    ).status,
    409,
  );
  const counts = await pool.query(
    `select
       (select count(*) from booking_request_status_history where booking_request_id = $1)::int as history,
       (select count(*) from messages where conversation_id = $2)::int as messages`,
    [draft.id, thread.id],
  );
  assert.deepEqual(counts.rows, [{ history: 1, messages: 2 }]);

  const custom = {
    ...submission(),
    conversationId: otherThread.id,
    requestedDays: [
      {
        date: "2099-07-10",
        guestCount: 40,
        services: [{ serviceId: services[0].id }],
      },
    ],
  };
  const responses = await Promise.all([
    request(path, catalogCustomer, custom),
    request(path, catalogCustomer, { ...custom, submissionKey: randomUUID() }),
  ]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
});

async function readChatResponse(
  pending: Response | Promise<Response>,
  status = 200,
) {
  const response = await pending;
  assert.equal(response.status, status, await response.clone().text());

  return response.json();
}

function organizerChat(
  path: string,
  cookie: string,
  organizerId = alphaId,
  body?: unknown,
) {
  const headers = new Headers({ cookie, "X-Organizer-Id": organizerId });

  if (body) headers.set("content-type", "application/json");

  return app.request(`/v1/organizer-operations${path}`, {
    headers,
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function organizerInbox(cookie: string, organizerId = alphaId) {
  return organizerConversationInboxSchema.parse(
    await readChatResponse(
      organizerChat("/conversation-inbox?limit=50", cookie, organizerId),
    ),
  ).items;
}

async function assertRealtimeAccess(
  cookie: string,
  conversationId: string,
  allowed: boolean,
) {
  const {
    rows: [session],
  } = await pool.query(
    "select id, user_id from sessions where token_hash = $1",
    [hashSessionToken(cookie.slice("em_session=".length))],
  );
  const claims = {
    role: "authenticated",
    sub: session.user_id,
    clemora_scope: "conversation_messages",
    clemora_session_id: session.id,
    conversation_id: conversationId,
  };
  const result = await readChatResponse(
    request("/auth/realtime-token", cookie, { conversationId }),
    allowed ? 200 : 404,
  );

  if (allowed) {
    const { payload } = await jwtVerify(
      result.token,
      new TextEncoder().encode(realtimeTestKey),
      { algorithms: ["HS256"], audience: "authenticated" },
    );
    assert.deepEqual(
      Object.fromEntries(Object.keys(claims).map((key) => [key, payload[key]])),
      claims,
    );
  }

  const policy = await db.transaction().execute(async (trx) => {
    await sql`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`.execute(
      trx,
    );

    return sql<{ allowed: boolean }>`
      select clemora_realtime_access.can_receive_conversation(${`conversation:${conversationId}`}) as allowed
    `.execute(trx);
  });

  assert.equal(policy.rows[0]?.allowed, allowed);
}

test("signed-in storefront chats resume per customer and organizer and open the manager inbox on the first committed message", async () => {
  const customer = await session("Direct-chat-customer");
  const inquiryMember = await session(
    "Direct-chat-inquiry-member",
    "customer",
    {
      id: alphaId,
      role: "customer",
    },
  );
  const directPath = "/messages/conversation?organizerSlug=alpha";
  const {
    rows: [privateThread],
  } = await pool.query(
    `insert into conversations (organizer_id, customer_id, ai_enabled, ai_handoff)
       select $1, user_id, false, '{"visibility":"customer_only"}'::jsonb
       from sessions where token_hash = $2 returning id`,
    [alphaId, hashSessionToken(customer.slice("em_session=".length))],
  );
  const privateMessage = await readChatResponse(
    request("/messages/conversation/messages", customer, {
      conversationId: privateThread.id,
      body: "Keep this in the private organizer assistant history",
    }),
    201,
  );

  const [direct, resumed, otherOrganizer, otherCustomer] = await Promise.all([
    readChatResponse(request(directPath, customer)),
    readChatResponse(request(directPath, customer)),
    readChatResponse(
      request("/messages/conversation?organizerSlug=beta", customer),
    ),
    readChatResponse(request(directPath, inquiryMember)),
  ]);
  const { id, organizerId } = direct.conversation;
  assert.equal(direct.conversation.isOrganizerAssistant, false);
  assert.equal(organizerId, alphaId);
  assert.deepEqual(direct.messages, []);
  assert.equal(resumed.conversation.id, id);
  assert.notEqual(id, privateThread.id);
  assert.notEqual(id, otherOrganizer.conversation.id);
  assert.notEqual(id, otherCustomer.conversation.id);
  await pool.query(
    "update conversations set ai_enabled = false where id = $1",
    [id],
  );

  const threadPath = `/conversations/${id}`;
  const reply = { requestId: randomUUID(), body: "Hello from Alpha Events" };
  const send = {
    requestId: randomUUID(),
    conversationId: id,
    body: "Can we discuss a storefront booking?",
  };

  const assertHidden = async () => {
    for (const manager of [alphaAdmin, memberSystemAdmin]) {
      assert.equal(
        (await organizerInbox(manager)).some(
          (item) => item.conversationId === id,
        ),
        false,
      );
      await readChatResponse(organizerChat(threadPath, manager), 404);
      await readChatResponse(
        organizerChat(threadPath + "/messages", manager, alphaId, reply),
        404,
      );
    }
  };

  await assertHidden();
  await assertRealtimeAccess(alphaAdmin, id, false);

  await pool.query(`
    alter table messages add constraint reject_first_storefront_message
    check (body <> 'Can we discuss a storefront booking?') not valid
  `);

  try {
    await readChatResponse(
      request("/messages/conversation/messages", customer, send),
      500,
    );
    await assertHidden();
  } finally {
    await pool.query(
      "alter table messages drop constraint reject_first_storefront_message",
    );
  }

  const sent = await readChatResponse(
    request("/messages/conversation/messages", customer, send),
    201,
  );
  assert.equal(sent.assistantMessage, null);

  for (const manager of [alphaAdmin, memberSystemAdmin]) {
    const entry = (await organizerInbox(manager)).find(
      (item) => item.conversationId === id,
    );

    assert.equal(entry?.lastMessageId, sent.message.id);
    assert.equal(entry?.inquiryId, null);
    const thread = await readChatResponse(organizerChat(threadPath, manager));
    assert.equal(thread.conversation.organizerId, alphaId);
    assert.equal(thread.messages[0].body, send.body);
  }

  for (const [excluded, workspace] of [
    [betaAdmin, betaId],
    [inquiryMember, alphaId],
  ]) {
    assert.equal(
      (await organizerInbox(excluded, workspace)).some(
        (item) => item.conversationId === id,
      ),
      false,
    );
    await readChatResponse(organizerChat(threadPath, excluded, workspace), 404);
    await readChatResponse(
      organizerChat(threadPath + "/messages", excluded, workspace, reply),
      404,
    );
    await assertRealtimeAccess(excluded, id, false);
  }

  await readChatResponse(
    request(`/messages/conversations/${id}`, stranger),
    404,
  );
  await readChatResponse(
    request("/messages/conversation/messages", stranger, {
      ...send,
      requestId: randomUUID(),
    }),
    404,
  );
  await assertRealtimeAccess(alphaAdmin, id, true);

  const image = await db
    .insertInto("message_images")
    .values({
      message_id: sent.message.id,
      position: 0,
      storage_key: `message-images/${randomUUID()}.png`,
      mime_type: "image/png",
      byte_size: 3,
      content_hash: "a".repeat(64),
      interpretation: {
        summary: "Reference photo",
        objects: [],
        colors: [],
        styles: [],
        visibleText: null,
        uncertainty: [],
      },
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const imagePath = `/message-images/${image.id}`;
  const fetch = globalThis.fetch;
  setTestConfig(r2Fixture);
  globalThis.fetch = async (input) => {
    assert.ok(input instanceof Request);
    assert.equal(new URL(input.url).origin, r2Fixture.S3_API_URL);

    return new Response(new Uint8Array([1, 2, 3]));
  };

  try {
    for (const allowed of [customer, alphaAdmin, memberSystemAdmin]) {
      const response = await request(imagePath, allowed);
      assert.equal(response.status, 200);
      assert.deepEqual(
        new Uint8Array(await response.arrayBuffer()),
        new Uint8Array([1, 2, 3]),
      );
    }

    for (const excluded of [undefined, stranger, inquiryMember, betaAdmin])
      assert.equal((await request(imagePath, excluded)).status, 404);

    const { Image } = await import("imagescript");
    const photo = Buffer.from(
      await new Image(1, 1).fill(0x0000ffff).encodePNG(),
    );
    const form = new FormData();
    form.append("conversationId", otherOrganizer.conversation.id);
    form.append(
      "images",
      new File([photo], "reference.png", { type: "image/png" }),
    );
    const uploaded = await readChatResponse(
      app.request("/v1/messages/conversation/messages", {
        method: "POST",
        headers: { cookie: customer },
        body: form,
      }),
      201,
    );
    const job = await db
      .selectFrom("background_jobs")
      .select("organizer_id")
      .where("type", "=", "process_image_message")
      .where("dedupe_key", "=", uploaded.message.id)
      .executeTakeFirstOrThrow();

    assert.equal(job.organizer_id, betaId);
    assert.ok(
      (await organizerInbox(betaAdmin, betaId)).some(
        (item) => item.conversationId === otherOrganizer.conversation.id,
      ),
    );
  } finally {
    globalThis.fetch = fetch;
  }

  const response = await readChatResponse(
    organizerChat(threadPath + "/messages", alphaAdmin, alphaId, reply),
    201,
  );
  const reread = await readChatResponse(request(directPath, customer));
  assert.equal(reread.messages.at(-1).id, response.message.id);
  assert.equal(reread.messages.at(-1).body, reply.body);
  const privateHistory = await readChatResponse(
    request(`/messages/conversations/${privateThread.id}`, customer),
  );
  assert.equal(privateHistory.conversation.id, privateThread.id);
  assert.equal(privateHistory.messages.length, 1);
  assert.equal(privateHistory.messages[0].id, privateMessage.message.id);
  await readChatResponse(
    organizerChat(`/conversations/${privateThread.id}`, alphaAdmin),
    404,
  );
});

test("returning storefront guests can resume and claim private chat history", async () => {
  const bootstrap = "/guest/conversation";
  const started = await request(bootstrap, undefined, {
    organizerSlug: "alpha",
  });
  const guestCookie = started.headers.get("set-cookie")?.split(";")[0];
  const { conversation: empty } = await readChatResponse(started);
  assert.ok(guestCookie);
  assert.equal(empty.isOrganizerAssistant, false);
  const {
    rows: [conversation],
  } = await pool.query(
    `insert into conversations (organizer_id, guest_identity_id, ai_enabled, ai_handoff)
       select organizer_id, guest_identity_id, false, '{"visibility":"customer_only"}'::jsonb
       from conversations where id = $1 returning id`,
    [empty.id],
  );
  const direct = { organizerSlug: "alpha" };
  const guestPath = `/guest/conversations/${conversation.id}`;
  const sent = await readChatResponse(
    request(guestPath + "/messages", guestCookie, {
      requestId: randomUUID(),
      body: "Keep my earlier storefront question",
    }),
    201,
  );
  await pool.query(
    "update conversations set created_at = clock_timestamp() where id = $1",
    [empty.id],
  );

  const resumed = await readChatResponse(
    request(bootstrap, guestCookie, direct),
  );
  assert.equal(resumed.conversation.id, conversation.id);
  assert.equal(resumed.conversation.isOrganizerAssistant, true);
  assert.deepEqual(
    resumed.messages.map(({ id }: { id: string }) => id),
    [sent.message.id],
  );
  await readChatResponse(
    organizerChat(`/conversations/${conversation.id}`, alphaAdmin),
    404,
  );
  await assertRealtimeAccess(alphaAdmin, conversation.id, false);
  await readChatResponse(request(guestPath), 404);
  const otherStorefront = await readChatResponse(
    request(bootstrap, guestCookie, { ...direct, organizerSlug: "beta" }),
  );
  assert.equal(otherStorefront.conversation.organizerId, betaId);
  assert.equal(otherStorefront.conversation.isOrganizerAssistant, false);
  assert.deepEqual(otherStorefront.messages, []);

  const customer = await session("Returning-guest-claimant");
  assert.deepEqual(
    await readChatResponse(
      request(guestPath + "/claim", `${customer}; ${guestCookie}`, {}),
    ),
    { conversationId: conversation.id, organizerSlug: "alpha" },
  );
  await readChatResponse(request(guestPath, guestCookie), 404);
});

test("a storefront guest chat reaches the manager after sending and keeps its history when claimed", async () => {
  const customer = await session("Direct-chat-claimant");
  const started = await request("/guest/conversation", undefined, {
    organizerSlug: "alpha",
  });
  const guestCookie = started.headers.get("set-cookie")?.split(";")[0];
  const { conversation } = await readChatResponse(started);
  assert.ok(guestCookie);
  assert.equal(conversation.organizerId, alphaId);
  const id = conversation.id;
  await pool.query(
    "update conversations set ai_enabled = false where id = $1",
    [id],
  );
  const staffPath = `/conversations/${id}`;
  const guestPath = `/guest/conversations/${id}`;
  await readChatResponse(organizerChat(staffPath, alphaAdmin), 404);
  assert.equal(
    (await organizerInbox(alphaAdmin)).some(
      (item) => item.conversationId === id,
    ),
    false,
  );
  const send = { requestId: randomUUID(), body: "A question from a guest" };
  const sent = await readChatResponse(
    request(guestPath + "/messages", guestCookie, send),
    201,
  );
  assert.equal(
    (await organizerInbox(alphaAdmin)).find(
      (item) => item.conversationId === id,
    )?.lastMessageId,
    sent.message.id,
  );
  const detail = await readChatResponse(organizerChat(staffPath, alphaAdmin));
  assert.equal(detail.messages[0].id, sent.message.id);
  assert.equal(detail.conversation.customerId, null);
  await assertRealtimeAccess(alphaAdmin, id, true);
  await readChatResponse(
    request("/auth/realtime-token", guestCookie, { conversationId: id }),
    401,
  );
  const reply = await readChatResponse(
    organizerChat(staffPath + "/messages", alphaAdmin, alphaId, {
      requestId: randomUUID(),
      body: "Happy to help with your storefront question",
    }),
    201,
  );
  const directPath = "/messages/conversation?organizerSlug=alpha";
  const earlier = await readChatResponse(request(directPath, customer));
  assert.notEqual(earlier.conversation.id, id);

  const claimed = await readChatResponse(
    request(guestPath + "/claim", `${customer}; ${guestCookie}`, {}),
  );
  assert.deepEqual(claimed, { conversationId: id, organizerSlug: "alpha" });
  assert.deepEqual(
    await readChatResponse(
      request(guestPath + "/claim", `${customer}; ${guestCookie}`, {}),
    ),
    claimed,
  );
  const resumed = await readChatResponse(request(directPath, customer));
  assert.equal(resumed.conversation.id, id);
  assert.deepEqual(
    resumed.messages.map(({ id }: { id: string }) => id),
    [sent.message.id, reply.message.id],
  );
  await readChatResponse(request(guestPath, guestCookie), 404);
  await readChatResponse(
    request(guestPath + "/messages", guestCookie, {
      ...send,
      requestId: randomUUID(),
    }),
    404,
  );
});

test("customers can start a fresh chat with a published storefront", async () => {
  const customer = await session("Fresh-storefront-chat-customer");
  const path = "/messages/conversations";
  const resumePath = "/messages/conversation?organizerSlug=alpha";
  const defaultPath = "/messages/storefront-default-conversation";
  const alphaDefault = defaultPath + "?organizerSlug=alpha";
  const input = { organizerSlug: "alpha" };

  await readChatResponse(request(alphaDefault, ""), 401);
  await readChatResponse(request(defaultPath, customer), 400);
  assert.deepEqual(await readChatResponse(request(alphaDefault, customer)), {
    conversationId: null,
  });
  assert.deepEqual(
    (await readChatResponse(request(path, customer))).conversations,
    [],
  );

  await readChatResponse(request(path, customer, { organizerSlug: "" }), 400);
  await readChatResponse(
    request(path, customer, { ...input, organizerSlug: "missing-storefront" }),
    404,
  );

  const original = await readChatResponse(request(path, customer, input), 201);
  assert.deepEqual(await readChatResponse(request(alphaDefault, customer)), {
    conversationId: original.conversation.id,
  });
  const sent = await readChatResponse(
    request("/messages/conversation/messages", customer, {
      conversationId: original.conversation.id,
      requestId: randomUUID(),
      body: "Keep this message in the original chat",
    }),
    201,
  );
  const fresh = await readChatResponse(request(path, customer, input), 201);
  const { id } = fresh.conversation;

  assert.notEqual(id, original.conversation.id);
  assert.equal(fresh.conversation.customerId, original.conversation.customerId);
  assert.equal(fresh.conversation.organizerId, alphaId);
  assert.deepEqual(fresh.messages, []);
  const firstPage = await readChatResponse(
    request(path + "?limit=1", customer),
  );
  assert.equal(firstPage.conversations[0].id, id);
  assert(firstPage.nextCursor);
  assert.deepEqual(await readChatResponse(request(alphaDefault, customer)), {
    conversationId: original.conversation.id,
  });
  assert.deepEqual(
    await readChatResponse(
      request(defaultPath + "?organizerSlug=beta", customer),
    ),
    { conversationId: null },
  );
  const otherCustomer = await session("Other-default-storefront-chat-customer");
  assert.deepEqual(
    await readChatResponse(request(alphaDefault, otherCustomer)),
    {
      conversationId: null,
    },
  );

  await readChatResponse(
    organizerChat(`/conversations/${id}`, alphaAdmin),
    404,
  );

  const history = await readChatResponse(
    request(`${path}/${original.conversation.id}`, customer),
  );
  assert.equal(history.messages[0].id, sent.message.id);
  const resumed = await readChatResponse(request(resumePath, customer));
  assert.equal(resumed.conversation.id, original.conversation.id);
  assert.equal(resumed.messages[0].id, sent.message.id);

  await readChatResponse(
    request("/messages/conversation/messages", customer, {
      conversationId: id,
      requestId: randomUUID(),
      body: "This message belongs to the new chat",
    }),
    201,
  );
  await readChatResponse(organizerChat(`/conversations/${id}`, alphaAdmin));
  const latest = await readChatResponse(request(resumePath, customer));
  assert.equal(latest.conversation.id, id);
  assert.deepEqual(await readChatResponse(request(alphaDefault, customer)), {
    conversationId: id,
  });
  await readChatResponse(
    organizerChat(`/conversations/${id}`, betaAdmin, betaId),
    404,
  );
});

test("unscoped customer chat requests start or resume private SALIKHA threads", async () => {
  const customer = await session("Salikha-chat-customer");
  const [first, concurrent] = await Promise.all([
    readChatResponse(request("/messages/conversation", customer)),
    readChatResponse(request("/messages/conversation", customer)),
  ]);

  assert.equal(first.conversation.organizerId, null);
  assert.equal(concurrent.conversation.id, first.conversation.id);

  const requests = [
    request("/messages/conversations", customer, {}),
    ...[false, true].map((json) => {
      const headers = new Headers({ cookie: customer });

      if (json) headers.set("Content-Type", "application/json");

      return app.request("/v1/messages/conversations", {
        method: "POST",
        headers,
      });
    }),
  ];

  for (const response of requests) {
    const { conversation } = await readChatResponse(response, 201);

    assert.equal(conversation.organizerId, null);
    assert.equal(conversation.organizerSlug, null);
    assert.equal(conversation.organizerName, null);
  }

  const { conversation } = await readChatResponse(
    request("/messages/conversations", customer, {}),
    201,
  );
  const { id } = conversation;
  const existing = await db
    .insertInto("conversations")
    .values({
      customer_id: conversation.customerId,
      organizer_id: alphaId,
      ai_enabled: false,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .updateTable("conversations")
    .set({ ai_enabled: false })
    .where("id", "=", id)
    .execute();

  const sent = await readChatResponse(
    request("/messages/conversation/messages", customer, {
      body: "This belongs in SALIKHA",
    }),
    201,
  );
  const resumed = await readChatResponse(
    request("/messages/conversation", customer),
  );

  assert.equal(resumed.conversation.id, id);
  assert.deepEqual(
    resumed.messages.map(({ id }: { id: string }) => id),
    [sent.message.id],
  );
  const saved = await db
    .selectFrom("conversations")
    .select("organizer_id")
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  assert.equal(saved.organizer_id, null);

  const historical = await readChatResponse(
    request(`/messages/conversations/${existing.id}`, customer),
  );
  assert.equal(historical.conversation.organizerId, alphaId);
  assert.equal(historical.messages.length, 0);
  assert.equal(
    (await organizerInbox(alphaAdmin)).some(
      (item) => item.conversationId === id,
    ),
    false,
  );
  await readChatResponse(
    organizerChat(`/conversations/${id}`, alphaAdmin),
    404,
  );
  await readChatResponse(
    organizerChat(`/conversations/${id}/messages`, alphaAdmin, alphaId, {
      body: "No organizer access",
    }),
    404,
  );
  await assertRealtimeAccess(alphaAdmin, id, false);
});

test("daily inquiry selections persist by date and invalid catalog choices roll back", async () => {
  const path = `/organizers/${alphaId}/inquiries`;
  const input = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    contactName: "Daily Customer",
    phoneNumber: "+639171234567",
    timeZone: "Asia/Manila",
    requestedDays: [
      {
        date: "2099-08-02",
        startsAt: "2099-08-02T20:30:00+08:00",
        endsAt: "2099-08-04T07:15:00+08:00",
        guestCount: 25,
        packageId: alphaPackageId,
        services: [{ serviceId: alphaServiceId, requestedHours: 3 }],
      },
      {
        date: "2099-08-01",
        guestCount: 12,
        services: [{ serviceId: alphaServiceId, requestedHours: 2 }],
      },
    ],
  };
  assert.equal((await request(path, platformAdmin, input)).status, 403);
  const timeKey = randomUUID();
  const invalidTimes = await request(path, buyer, {
    ...input,
    submissionKey: timeKey,
    requestedDays: [{ ...input.requestedDays[0], startsAt: null }],
  });
  assert.equal(invalidTimes.status, 400, await invalidTimes.clone().text());
  assert.equal(
    (
      await pool.query(
        "select id from booking_requests where submission_key=$1",
        [timeKey],
      )
    ).rowCount,
    0,
  );
  const invalidKey = randomUUID();
  const invalid = await request(path, buyer, {
    ...input,
    submissionKey: invalidKey,
    requestedDays: [{ ...input.requestedDays[0], packageId: betaPackageId }],
  });
  assert.equal(invalid.status, 404, await invalid.clone().text());
  assert.equal((await invalid.json()).code, "listing_unavailable");
  assert.equal(
    Number(
      (
        await pool.query(
          "select count(*) from booking_requests where submission_key=$1",
          [invalidKey],
        )
      ).rows[0].count,
    ),
    0,
  );
  const first = await request(path, buyer, input);
  assert.equal(first.status, 201, await first.clone().text());
  const receipt = await first.json();
  const retry = await request(path, buyer, input);
  assert.equal(retry.status, 201, await retry.clone().text());
  assert.deepEqual(await retry.json(), receipt);
  const rows = await pool.query(
    `select d.id, d.event_date::text as date, d.guest_count, d.starts_at, d.ends_at, p.package_id,
    s.service_id, s.requested_hours::text as hours from event_days d
    left join event_days_package p on p.event_day_id=d.id
    left join event_days_services s on s.event_day_id=d.id
    where d.booking_request_id=$1 order by d.event_date`,
    [receipt.inquiryId],
  );
  assert.deepEqual(
    rows.rows.map(({ date, guest_count, package_id, service_id, hours }) => ({
      date,
      guest_count,
      package_id,
      service_id,
      hours,
    })),
    [
      {
        date: "2099-08-01",
        guest_count: 12,
        package_id: null,
        service_id: alphaServiceId,
        hours: "2",
      },
      {
        date: "2099-08-02",
        guest_count: 50,
        package_id: alphaPackageId,
        service_id: alphaServiceId,
        hours: "3",
      },
    ],
  );
  assert.equal(new Set(rows.rows.map((row) => row.id)).size, 2);
  assert.equal(
    rows.rows[1].starts_at.toISOString(),
    "2099-08-02T12:30:00.000Z",
  );
  assert.equal(rows.rows[1].ends_at, null);
});

test("submission evidence fixes source across retries and scopes inquiry-only access", async () => {
  const base = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    contactName: "Evidence Buyer",
    phoneNumber: "+639171234567",
    timeZone: "Asia/Manila",
    requestedDays: [
      { date: "2099-09-03", guestCount: 25, packageId: alphaPackageId },
    ],
  };
  const storefrontPath = `/organizers/${alphaId}/inquiries`;
  const first = await request(storefrontPath, buyer, base);
  assert.equal(first.status, 201, await first.clone().text());
  const inquiry = await first.json();
  const retry = await request(storefrontPath, buyer, base);
  assert.equal(retry.status, 201, await retry.clone().text());
  assert.deepEqual(await retry.json(), inquiry);
  assert.equal((await request("/booking-requests", buyer, base)).status, 409);

  const evidence = await pool.query(
    `select a.action, a.organizer_id = b.organizer_id as organizer_matches,
      a.actor_id = b.customer_id as customer_matches,
      a.created_at = b.submitted_at as timestamp_matches
     from audit_events a join booking_requests b on b.id = a.entity_id
     where a.entity_type = 'booking_request' and b.id = $1
       and a.action like 'booking_request.submitted_%'`,
    [inquiry.inquiryId],
  );
  assert.deepEqual(evidence.rows, [
    {
      action: "booking_request.submitted_storefront",
      organizer_matches: true,
      customer_matches: true,
      timestamp_matches: true,
    },
  ]);

  const ownerId = (
    await pool.query("select user_id from sessions where token_hash=$1", [
      hashSessionToken(alphaAdmin.slice("em_session=".length)),
    ])
  ).rows[0].user_id;
  const ownerPath = `/organizer-workspaces/alpha/inquiries/${inquiry.inquiryId}`;
  assert.equal((await request(ownerPath, alphaAdmin)).status, 200);
  await pool.query(
    "update organizer_memberships set activated_at=null where organizer_id=$1 and user_id=$2",
    [alphaId, ownerId],
  );

  try {
    assert.equal((await request(ownerPath, alphaAdmin)).status, 403);
  } finally {
    await pool.query(
      "update organizer_memberships set activated_at=now() where organizer_id=$1 and user_id=$2",
      [alphaId, ownerId],
    );
  }

  const inquiryPath = `/organizer-workspaces/alpha/inquiries/${inquiry.inquiryId}`;
  const conversationPath = `/organizer-workspaces/alpha/conversations/${inquiry.conversationId}`;
  assert.equal((await request(inquiryPath, buyer)).status, 200);
  assert.equal((await request(conversationPath, buyer)).status, 200);
  assert.equal(
    (await request(`/admin/booking-requests/${inquiry.inquiryId}`, alphaAdmin))
      .status,
    403,
  );

  // A one-microsecond mismatch must fail even though JavaScript Date loses it.
  await pool.query(
    `update audit_events set created_at = created_at + interval '1 microsecond'
     where entity_type = 'booking_request' and entity_id = $1
       and action = 'booking_request.submitted_storefront'`,
    [inquiry.inquiryId],
  );
  assert.equal((await request(inquiryPath, buyer)).status, 404);
  assert.equal((await request(conversationPath, buyer)).status, 404);
  assert.equal((await request(inquiryPath, alphaAdmin)).status, 200);
  assert.equal((await request(storefrontPath, buyer, base)).status, 409);

  const manualInput = { ...base, submissionKey: randomUUID() };
  const manualResponse = await request("/booking-requests", buyer, manualInput);
  assert.equal(manualResponse.status, 201, await manualResponse.clone().text());
  const { bookingRequest: manual } = await manualResponse.json();
  assert.equal(
    (await request(`/organizer-workspaces/alpha/inquiries/${manual.id}`, buyer))
      .status,
    404,
  );
  assert.equal(
    (
      await request(
        `/organizer-workspaces/alpha/inquiries/${manual.id}`,
        alphaAdmin,
      )
    ).status,
    200,
  );
  assert.equal(
    (await request(`/admin/booking-requests/${manual.id}`, alphaAdmin)).status,
    403,
  );
  assert.equal((await request(storefrontPath, buyer, manualInput)).status, 409);
});
