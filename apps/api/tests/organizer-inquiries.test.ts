import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { organizerConversationInboxSchema } from "@event-management/contracts/inquiry-desk";
import { inquiryDayCheckGroups } from "@event-management/contracts/inquiry-workflow";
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
    "insert into services (organizer_id, name, slug, description, hourly_rate_pesos) values ($1, 'Alpha Florals', 'florals', 'Fresh flowers', 1000) returning id",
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
  requestedDays: [{ date: "2099-07-08" }],
  venueDetails: "Davao",
  guestCount: 55,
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
    `insert into services (organizer_id,name,slug,description,hourly_rate_pesos) values
      ($1,'Other Florals','other-florals','Fresh flowers',300),
      ($2,'Unpriced Florals','unpriced-florals','Fresh flowers',null) returning id`,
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
    "insert into services (organizer_id, name, slug, description, hourly_rate_pesos) values ($1, 'Private Service', 'private-service', 'Hidden', 1000) returning id",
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

  const sections = [
    {
      id: randomUUID(),
      title: "Linked listings",
      widgets: [
        {
          id: randomUUID(),
          type: "package",
          x: 0,
          y: 0,
          w: 6,
          h: 4,
          markdown: "",
          mediaId: null,
          alt: "",
          caption: "",
          autoplay: false,
          packageId: pkg.rows[0].id,
        },
        {
          id: randomUUID(),
          type: "service",
          x: 6,
          y: 0,
          w: 6,
          h: 4,
          markdown: "",
          mediaId: null,
          alt: "",
          caption: "",
          autoplay: false,
          serviceId: service.rows[0].id,
        },
      ],
    },
  ];
  await pool.query("update packages set canvas = $2::jsonb where id = $1", [
    alphaPackageId,
    JSON.stringify(sections),
  ]);
  await pool.query(
    "update services set canvas = $2::jsonb where organizer_id = $1 and slug = 'florals'",
    [alphaId, JSON.stringify(sections)],
  );

  for (const path of [
    `/packages/${alphaPackageId}`,
    "/services/slug/florals",
  ]) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    const body = await response.json();
    assert.equal(body.sections[0].widgets[0].package, null);
    assert.equal(body.sections[0].widgets[1].service, null);
  }

  await pool.query("update packages set canvas = '[]'::jsonb where id = $1", [
    alphaPackageId,
  ]);
  await pool.query(
    "update services set canvas = '[]'::jsonb where organizer_id = $1 and slug = 'florals'",
    [alphaId],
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
    packageId: alphaPackageId,
  };
  const alphaPath = `/organizers/${alphaId}/inquiries`;
  const betaPath = `/organizers/${betaId}/inquiries`;

  assert.equal((await request(alphaPath, undefined, selected)).status, 401);
  assert.equal((await request(alphaPath, platformAdmin, selected)).status, 403);
  assert.equal(
    (
      await request(alphaPath, buyer, {
        ...data,
        packageId: betaPackageId,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(alphaPath, buyer, {
        ...data,
        packageId: archivedPackageId,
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
    `select b.reference,
      (select count(*) from booking_request_status_history h where h.booking_request_id = b.id)::int as statuses,
      (select count(*) from messages m where m.conversation_id = c.id)::int as messages
      from booking_requests b join conversations c on c.booking_request_id = b.id
      where b.submission_key = $1 and b.organizer_id = $2`,
    [data.submissionKey, alphaId],
  );
  assert.equal(rows.length, 1);
  assert.match(rows[0].reference, /^BR-[A-F0-9-]{36}$/);
  assert.deepEqual([rows[0].statuses, rows[0].messages], [1, 1]);

  const betaResponse = await request(betaPath, buyer, {
    ...data,
    packageId: betaPackageId,
  });
  assert.equal(betaResponse.status, 201, await betaResponse.clone().text());
  const beta = await betaResponse.json();
  assert.notEqual(beta.inquiryId, alpha.inquiryId);

  const serviceResponse = await request(alphaPath, buyer, {
    ...submission(),
    services: [{ serviceId: alphaServiceId }],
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
  assert.equal(alphaBooking.packageId, alphaPackageId);
  assert.equal(alphaBooking.organizerName, "Alpha Events");
  assert.equal(alphaBooking.exceedsGuestCapacity, true);
  assert.equal(alphaBooking.status, "under_review");
  assert.equal(alphaBooking.inquiryDetails.budget, "15000 PHP");
  const { bookingRequest: betaBooking } = await (
    await request(betaBookingPath, betaAdmin)
  ).json();
  assert.equal(betaBooking.packageId, betaPackageId);
  assert.equal(alphaBooking.packageName, "Garden Wedding");
  assert.equal(betaBooking.packageName, alphaBooking.packageName);
  assert.equal(betaBooking.inquiryDetails.notes, "Garden setup");
  const serviceThread = await (
    await request(`${alphaInboxPath}/${service.conversationId}`, alphaAdmin)
  ).json();
  assert.match(serviceThread.messages[0].body, /Alpha Florals/);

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
  assert.equal(
    Number(
      (await pool.query("select count(*) from background_jobs")).rows[0].count,
    ),
    0,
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
  assert.ok(paths[`${confirmationPath}/budget`].post);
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
  const {
    submissionKey: _submissionKey,
    venueDetails,
    notes,
    budget: _budget,
    ...fields
  } = submission();
  const created = await request("/booking-requests", buyer, {
    ...fields,
    preferredVenueLocation: venueDetails,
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

test("unified inquiry saves flexible dates and mixed organizer selections, and retries once", async () => {
  const venue = await pool.query(
    "insert into venues (organizer_id, name, slug, published_at) values ($1, 'Garden Hall', 'inquiry-hall', now()) returning id",
    [alphaId],
  );
  const second = await pool.query(
    "insert into services (organizer_id, name, slug, description) values ($1, 'Music', 'inquiry-music', 'Music') returning id",
    [alphaId],
  );
  const otherService = await pool.query(
    "insert into services (organizer_id, name, slug, description) values ($1, 'Beta Music', 'inquiry-beta', 'Music') returning id",
    [betaId],
  );
  const hiddenVenue = await pool.query(
    "insert into venues (organizer_id, name, slug, published_at) values ($1, 'Hidden', 'inquiry-hidden', null) returning id",
    [alphaId],
  );
  const input = {
    ...submission(),
    requestedDays: [],
    dateFlexible: true,
    datePreference: "Any Saturday",
    packageId: alphaPackageId,
    venueId: venue.rows[0].id,
    venueMode: "catalog",
    services: [
      { serviceId: alphaServiceId, requestedHours: 3, notes: "Ivory roses" },
      { serviceId: second.rows[0].id },
      {
        customName: "Bilingual host",
        requestedHours: 1.5,
        notes: "Cebuano and English",
      },
    ],
  };
  const path = `/organizers/${alphaId}/inquiries`;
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
  const { rows } = await pool.query(
    "select * from booking_requests where id = $1",
    [receipt.inquiryId],
  );
  assert.equal(Object.keys(rows[0]).length, 16);
  assert.deepEqual(rows[0].agreed_details, {});
  assert.equal(rows[0].venue_id, venue.rows[0].id);
  const days = await pool.query(
    "select id from event_days where booking_request_id = $1",
    [receipt.inquiryId],
  );
  assert.equal(days.rowCount, 0);
  const services = await pool.query(
    `select organizer_id, service_id, service_name, requested_hours, notes, added_by, pricing, offer
     from event_services where booking_request_id = $1 order by created_at, id`,
    [receipt.inquiryId],
  );
  assert.deepEqual(services.rows, [
    {
      organizer_id: alphaId,
      service_id: alphaServiceId,
      service_name: "Alpha Florals",
      requested_hours: "3",
      notes: "Ivory roses",
      added_by: "customer",
      pricing: {
        hourlyRatePesos: 1000,
        fixedPricePesos: null,
        includedHours: null,
      },
      offer: null,
    },
    {
      organizer_id: alphaId,
      service_id: second.rows[0].id,
      service_name: "Music",
      requested_hours: null,
      notes: null,
      added_by: "customer",
      pricing: null,
      offer: null,
    },
    {
      organizer_id: alphaId,
      service_id: null,
      service_name: "Bilingual host",
      requested_hours: "1.5",
      notes: "Cebuano and English",
      added_by: "customer",
      pricing: null,
      offer: null,
    },
  ]);
  assert.deepEqual(rows[0].inquiry_details, {
    contact: { name: "Test Buyer", phoneNumber: "09171234567" },
    dateFlexible: true,
    datePreference: "Any Saturday",
    package: { id: alphaPackageId, name: "Garden Wedding" },
    venue: { id: venue.rows[0].id, name: "Garden Hall" },
    guestCount: 55,
    venueMode: "catalog",
    venuePreference: "Davao",
    notes: "Garden setup",
    budget: "15000 PHP",
  });
  const unknown = await request(path, buyer, {
    ...submission(),
    requestedDays: [],
  });
  assert.equal(unknown.status, 201);
  const unknownRecord = await pool.query(
    `select inquiry_details, (select count(*)::int from event_days where booking_request_id = b.id) as days
     from booking_requests b where id = $1`,
    [(await unknown.json()).inquiryId],
  );
  assert.equal(unknownRecord.rows[0].inquiry_details.dateFlexible, false);
  assert.equal(unknownRecord.rows[0].days, 0);

  for (const services of [
    [{ customName: "Host" }, { customName: " host " }],
    [{ serviceId: alphaServiceId }, { serviceId: alphaServiceId }],
    [{ serviceId: alphaServiceId, customName: "Host" }],
  ])
    assert.equal(
      (await request(path, buyer, { ...submission(), services })).status,
      400,
    );

  assert.equal(
    (await request(path, buyer, { ...submission(), phoneNumber: "" })).status,
    400,
  );

  for (const selection of [
    { packageId: betaPackageId },
    { packageId: archivedPackageId },
    { venueId: randomUUID(), venueMode: "catalog" },
    { services: [{ serviceId: otherService.rows[0].id }] },
    { venueId: hiddenVenue.rows[0].id, venueMode: "catalog" },
  ]) {
    const invalid = await request(path, buyer, {
      ...submission(),
      ...selection,
    });
    assert.equal(invalid.status, 404, await invalid.clone().text());
    assert.equal((await invalid.json()).code, "listing_unavailable");
  }

  const multi = await request(path, buyer, {
    ...submission(),
    requestedDays: [{ date: "2099-07-09" }, { date: "2099-07-08" }],
  });
  assert.equal(multi.status, 201, await multi.clone().text());
  const record = await pool.query(
    "select day::text, status, starts_at, ends_at from event_days where booking_request_id = $1 order by day",
    [(await multi.json()).inquiryId],
  );
  assert.deepEqual(
    record.rows,
    ["2099-07-08", "2099-07-09"].map((day) => ({
      day,
      status: "requested",
      starts_at: null,
      ends_at: null,
    })),
  );
});

test("My events filters use original selections across submitted pages and stay customer scoped", async () => {
  const {
    rows: [venue],
  } = await pool.query(
    "insert into venues (organizer_id, name, slug, published_at) values ($1, 'Courtyard', 'filters-courtyard', now()) returning id",
    [alphaId],
  );
  const {
    rows: [betaService],
  } = await pool.query(
    "insert into services (organizer_id, name, slug, description, hourly_rate_pesos, published_at) values ($1, 'Alpha Florals', 'filter-florals', 'Fresh flowers', 1000, now()) returning id",
    [betaId],
  );
  const {
    rows: [organizerService, dayService],
  } = await pool.query(
    `insert into services (organizer_id, name, slug, description, hourly_rate_pesos, published_at)
     values ($1, 'Organizer Florals', 'filter-organizer-florals', 'Flowers', 1000, now()),
       ($1, 'Day Florals', 'filter-day-florals', 'Flowers', 1000, now()) returning id`,
    [alphaId],
  );

  async function submit(organizerId: string, fields: Record<string, unknown>) {
    const result = await request(
      `/organizers/${organizerId}/inquiries`,
      buyer,
      { ...submission(), ...fields },
    );
    assert.equal(result.status, 201, await result.clone().text());

    return (await result.json()).inquiryId as string;
  }

  const older = await submit(alphaId, {
    packageId: alphaPackageId,
    services: [{ serviceId: alphaServiceId }],
    venueId: venue.id,
    venueMode: "catalog",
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
    "update booking_requests set package_id = $1 where id = $2",
    [archivedPackageId, older],
  );
  await pool.query(
    `insert into event_services (organizer_id, booking_request_id, service_id, service_name, added_by)
     values ($1, $2, $3, 'Organizer Florals', 'organizer')`,
    [alphaId, older, organizerService.id],
  );
  await pool.query(
    `insert into event_services (organizer_id, booking_request_id, event_day_id, service_id, service_name, added_by)
     select $1, $2, id, $3, 'Day Florals', 'customer' from event_days
     where booking_request_id = $2 limit 1`,
    [alphaId, older, dayService.id],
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

  for (const filter of [
    `serviceId=${organizerService.id}`,
    `serviceId=${dayService.id}`,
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
    packageId: alphaPackageId,
    eventType: reviewed.eventType,
    contactName: reviewed.contactName,
    phoneNumber: reviewed.phoneNumber,
    timeZone: reviewed.timeZone,
    requestedDays: reviewed.requestedDays,
  };

  const results = await Promise.all([
    request("/booking-requests", stranger, legacy),
    request(`/organizers/${alphaId}/inquiries`, stranger, {
      ...reviewed,
      conversationId,
      packageId: alphaPackageId,
    }),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
  const reread = await (
    await request(`/messages/conversations/${conversationId}`, stranger)
  ).json();
  assert.ok(reread.conversation.bookingRequestId);
});

test("closed storefront replay, atomic recovery, and member inbox notification revocation", async () => {
  const path = `/organizers/${alphaId}/inquiries`;
  const memberPath = `/organizer-workspaces/${alphaId}`;
  const operationsPath = "/organizer-operations";
  const memberId = (await (await request("/me", buyer)).json()).id;
  const platformId = (await (await request("/me", platformAdmin)).json()).id;
  const input = {
    ...submission(),
    packageId: alphaPackageId,
  };

  const operations = (suffix: string, cookie: string, id = alphaId) =>
    app.request(`/v1${operationsPath}${suffix}`, {
      headers: { cookie, "X-Organizer-Id": id },
    });

  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'customer'), ($3, $4, 'customer')",
    [betaId, memberId, alphaId, platformId],
  );

  // Force the linked conversation insert to fail inside this submission's transaction.
  await pool.query(`
    create function fail_inquiry_conversation() returns trigger language plpgsql as $$
    begin
      raise exception 'fixture rejects conversation write';
    end $$;
    create trigger fail_inquiry_conversation before insert on conversations
      for each row execute function fail_inquiry_conversation();
  `);

  assert.equal(
    (await request(path, buyer, { ...input, expectedCustomerId: randomUUID() }))
      .status,
    403,
  );

  const before = await pool.query("select count(*) from notifications");

  try {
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
  assert.equal(customerRecord.bookingRequest.reference, receipt.reference);
  assert.equal(
    customerRecord.bookingRequest.organizerName,
    "Alpha Events Renamed",
  );
  assert.equal(customerRecord.bookingRequest.inquiryDetails.notes, input.notes);
  const inquiry = await operations(`/inquiries/${receipt.inquiryId}`, buyer);
  assert.equal(inquiry.status, 200);
  assert.equal(
    (await inquiry.json()).bookingRequest.reference,
    receipt.reference,
  );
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
  assert.equal(thread.conversation.bookingRequestReference, receipt.reference);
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
  assert.equal(notification.payload.bookingReference, receipt.reference);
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

test("organizers can quote and revise package-free storefront inquiries within their own workspace", async () => {
  const service = await pool.query(
    "insert into services (organizer_id, name, slug, description, hourly_rate_pesos) values ($1, 'Beta Styling', 'quote-styling', 'Styling', 1500) returning id",
    [betaId],
  );
  const serviceId = service.rows[0].id;
  const created = await request("/organizers/" + betaId + "/inquiries", buyer, {
    ...submission(),
    requestedDays: [],
    dateFlexible: true,
    datePreference: "Any Saturday",
    venueMode: "outside",
    venueDetails: "Customer garden",
    guestCount: 100,
    services: [{ serviceId, requestedHours: 3 }],
  });
  assert.equal(created.status, 201, await created.clone().text());
  const { inquiryId, conversationId } = await created.json();
  const path = "/organizer-operations/inquiries/" + inquiryId;

  function scoped(
    segment: string,
    cookie = betaAdmin,
    organizer = betaId,
    body?: unknown,
    method = body ? "POST" : "GET",
  ) {
    return app.request("/v1" + path + segment, {
      method,
      headers: {
        cookie,
        "X-Organizer-Id": organizer,
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }

  async function read(response: Response | Promise<Response>, status = 200) {
    const result = await response;
    assert.equal(result.status, status, await result.clone().text());

    return result.json();
  }

  const { bookingRequest } = await read(scoped(""));
  assert.equal(bookingRequest.packageId, null);
  assert.equal(bookingRequest.inquiryDetails.guestCount, 100);
  assert.equal(bookingRequest.inquiryDetails.dateFlexible, true);
  assert.equal(
    bookingRequest.inquiryDetails.venuePreference,
    "Customer garden",
  );
  assert.equal(bookingRequest.requestedServices[0].hours, 3);
  const { preparation: beforeOffer } = await read(
    scoped("/quotations/prepare"),
  );
  assert.equal(beforeOffer.packageId, null);
  assert.equal(beforeOffer.expectedPackageUpdatedAt, null);
  assert.equal(beforeOffer.baseAmountMinor, 0);
  assert.equal(beforeOffer.scope.requestedVenue, "Customer garden");
  assert.deepEqual(beforeOffer.scope.requestedServices, [
    { serviceId, name: "Beta Styling", hours: 3 },
  ]);
  assert.deepEqual(beforeOffer.items, []);
  const unpriced = await read(
    scoped("/quotations/send", betaAdmin, betaId, {
      requestId: randomUUID(),
      expectedBookingUpdatedAt: beforeOffer.expectedBookingUpdatedAt,
      expectedScopeRevision: beforeOffer.expectedScopeRevision,
      expectedPricingRevision: beforeOffer.expectedPricingRevision,
      expectedPackageUpdatedAt: null,
      packageId: null,
      currentOffer: null,
      revisionReason: null,
      items: [],
    }),
    400,
  );
  assert.match(unpriced.error, /priced venue, service or fee/);
  await read(scoped("/quotations", alphaAdmin, alphaId), 404);
  await read(scoped("/quotations/prepare", alphaAdmin), 403);
  await read(scoped("/quotations", buyer), 403);

  const addon = {
    expectedBookingUpdatedAt: bookingRequest.updatedAt,
    serviceId,
    totalHours: 3,
    pricing: {
      hourlyRatePesos: 1500,
      fixedPricePesos: null,
      includedHours: null,
    },
  };
  await read(
    scoped("/addons", betaAdmin, betaId, {
      ...addon,
      serviceId: alphaServiceId,
    }),
    409,
  );
  await read(scoped("/addons", betaAdmin, betaId, addon));
  const { preparation: unassigned } = await read(scoped("/quotations/prepare"));
  assert.deepEqual(unassigned.items, []);
  const workflow = await read(scoped("/workflow"));
  await read(
    scoped("/workflow", betaAdmin, betaId, {
      requestId: randomUUID(),
      expectedRevision: workflow.revision,
      expectedBookingRevision: workflow.bookingRevision,
      action: {
        kind: "save_day",
        dayId: null,
        day: {
          date: "2099-07-11",
          startsAt: null,
          endsAt: null,
          venueId: null,
          venueName: "Customer garden",
          venueDetails: null,
          setup: null,
          services: [
            {
              serviceId,
              preferenceId: workflow.servicePreferences[0].id,
              name: "Beta Styling",
              hours: 3,
              notes: null,
            },
          ],
        },
      },
    }),
  );
  const { preparation } = await read(scoped("/quotations/prepare"));
  assert.equal(preparation.items.length, 1);
  assert.equal(preparation.items[0].amountMinor, 450000);
  assert.equal(preparation.items[0].type, "service");
  assert.equal(preparation.items[0].catalogItemId, serviceId);

  const venueFee = {
    id: randomUUID(),
    direction: "add",
    kind: "addition",
    description: "Venue fee",
    amountMinor: 250000,
    serviceId: null,
  };
  const draftInput = {
    expectedBookingUpdatedAt: preparation.expectedBookingUpdatedAt,
    expectedScopeRevision: preparation.expectedScopeRevision,
    expectedPricingRevision: preparation.expectedPricingRevision,
    expectedPackageUpdatedAt: null,
    packageId: null,
    currentOffer: null,
    revisionReason: null,
    items: [venueFee],
  };
  await read(
    scoped("/quotations/draft", betaAdmin, betaId, {
      ...draftInput,
      expectedScopeRevision: undefined,
      expectedDraftRevision: null,
    }),
    400,
  );
  await read(
    scoped("/quotations/draft", betaAdmin, betaId, {
      ...draftInput,
      expectedScopeRevision: "0".repeat(64),
      expectedDraftRevision: null,
    }),
    409,
  );
  const { draft } = await read(
    scoped("/quotations/draft", betaAdmin, betaId, {
      ...draftInput,
      expectedDraftRevision: null,
    }),
  );
  await read(
    scoped("/quotations/send", betaAdmin, betaId, {
      ...draftInput,
      requestId: randomUUID(),
    }),
    409,
  );

  const input = {
    ...draftInput,
    requestId: randomUUID(),
    expectedDraftRevision: draft.revision,
  };
  await read(scoped("/quotations/send", alphaAdmin, alphaId, input), 404);
  const { quotation: original } = await read(
    scoped("/quotations/send", betaAdmin, betaId, input),
  );
  assert.equal(original.totalAmountMinor, 700000);
  assert.equal(original.offeredPackageId, null);
  assert.equal(original.baseAmountMinor, 0);
  const { app: edge } = await import("../src/edge/server.js");
  const replay = await read(
    edge.request("/v1" + path + "/quotations/send", {
      method: "POST",
      headers: {
        cookie: betaAdmin,
        "X-Organizer-Id": betaId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    }),
  );
  assert.deepEqual(replay.quotation, original);

  const { preparation: next } = await read(scoped("/quotations/prepare"));
  const revised = {
    ...input,
    requestId: randomUUID(),
    currentOffer: next.currentOffer,
    expectedDraftRevision: null,
    expectedScopeRevision: next.expectedScopeRevision,
    expectedPricingRevision: next.expectedPricingRevision,

    revisionReason: "Customer asked about pricing for 120 guests",
    items: [
      venueFee,
      {
        id: randomUUID(),
        direction: "add",
        kind: "addition",
        description: "20 additional guests",
        eventDayId: next.scope.days[0].id,
        amountMinor: 100000,
        serviceId: null,
      },
    ],
  };
  await read(
    scoped("/quotations/send", betaAdmin, betaId, {
      ...revised,
      expectedBookingUpdatedAt: "stale",
    }),
    409,
  );
  const current = await read(scoped("/quotations"));
  assert.equal(current.currentOffer.id, original.id);
  const { quotation: update } = await read(
    scoped("/quotations/send", betaAdmin, betaId, revised),
  );
  assert.equal(update.version, 2);
  assert.equal(update.totalAmountMinor, 800000);

  const readAudits = async () =>
    (
      await pool.query(
        `select action, organizer_id from audit_events
         where (entity_type = 'booking_request' and entity_id = $1
                and action in ('booking.custom_package_created', 'booking.addon_changed'))
            or (entity_type = 'quotation' and entity_id in ($2, $3)
                and action = 'quotation.sent')
         order by action`,
        [inquiryId, original.id, update.id],
      )
    ).rows;

  const expectedAudits = [
    "booking.addon_changed",
    "quotation.sent",
    "quotation.sent",
  ].map((action) => ({ action, organizer_id: betaId }));

  assert.deepEqual(await readAudits(), expectedAudits);

  // Reproduce audit rows written before organizers were passed to the writers.
  await pool.query(
    "update audit_events set organizer_id = $1 where entity_id in ($2, $3) and inquiry_workflow_booking_id is null",
    [alphaId, inquiryId, original.id],
  );
  const unrelated = await pool.query(
    `insert into audit_events (organizer_id, action, entity_type, entity_id)
     values ($1, 'fixture.unrelated', 'booking_request', $2) returning id`,
    [alphaId, inquiryId],
  );
  await pool.query(
    await readFile(
      new URL(
        "../prisma/migrations/20261206084520_repair_booking_audit_ownership/migration.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.deepEqual(await readAudits(), expectedAudits);
  assert.deepEqual(
    (
      await pool.query("select organizer_id from audit_events where id = $1", [
        unrelated.rows[0].id,
      ])
    ).rows,
    [{ organizer_id: alphaId }],
  );
  const { quotation: repairedReplay } = await read(
    scoped("/quotations/send", betaAdmin, betaId, input),
  );
  assert.equal(repairedReplay.id, original.id);
  assert.equal(repairedReplay.totalAmountMinor, original.totalAmountMinor);
  assert.deepEqual(await readAudits(), expectedAudits);

  const quotationPath = "/v1/organizer-operations/quotations";
  const quoteDetail = quotationPath + "/" + original.id;
  const betaResponse = await app.request(quoteDetail, {
    headers: { cookie: betaAdmin, "X-Organizer-Slug": "beta" },
  });
  assert.equal(betaResponse.headers.get("Cache-Control"), "private, no-store");
  const betaReview = await read(betaResponse);
  assert.equal(betaReview.id, original.id);
  assert.deepEqual(betaReview.scope, original.scope);
  assert.equal(betaReview.amountMinor, 700000);
  const updatedReview = await read(
    app.request(quotationPath + "/" + update.id, {
      headers: { cookie: betaAdmin, "X-Organizer-Slug": "beta" },
    }),
  );
  assert.deepEqual(
    updatedReview.items.find(
      (item: { id: string }) => item.id === revised.items[1].id,
    )?.eventDayIds,
    [next.scope.days[0].id],
  );

  const { quotations: ownQuotes } = await read(
    app.request(quotationPath, {
      headers: { cookie: betaAdmin, "X-Organizer-Id": betaId },
    }),
  );
  assert.ok(ownQuotes.some(({ id }: { id: string }) => id === update.id));

  await read(
    app.request(quoteDetail, {
      headers: { cookie: alphaAdmin, "X-Organizer-Id": alphaId },
    }),
    404,
  );
  await read(
    app.request(quoteDetail, {
      headers: { cookie: alphaAdmin, "X-Organizer-Slug": "beta" },
    }),
    403,
  );
  await read(
    app.request(quotationPath, { headers: { cookie: betaAdmin } }),
    403,
  );

  const membership = await pool.query(
    `insert into organizer_memberships (organizer_id, user_id, role)
     select $1, user_id, 'admin' from sessions where token_hash = $2 returning user_id`,
    [alphaId, hashSessionToken(betaAdmin.slice("em_session=".length))],
  );

  try {
    const { quotations: otherQuotes } = await read(
      app.request(quotationPath, {
        headers: { cookie: betaAdmin, "X-Organizer-Id": alphaId },
      }),
    );
    assert.ok(
      !otherQuotes.some(({ id }: { id: string }) => id === original.id),
    );
    await read(
      app.request(quoteDetail, {
        headers: {
          cookie: betaAdmin,
          "X-Organizer-Id": alphaId,
          "X-Organizer-Slug": "beta",
        },
      }),
      403,
    );
  } finally {
    await pool.query(
      "delete from organizer_memberships where organizer_id = $1 and user_id = $2",
      [alphaId, membership.rows[0].user_id],
    );
  }

  const older = await read(request("/quotations/" + original.id, buyer));
  assert.equal(older.quotation.totalAmountMinor, 700000);
  const latest = await read(request("/quotations/" + update.id, buyer));
  assert.equal(latest.quotation.totalAmountMinor, 800000);
  await read(request("/quotations/" + update.id, stranger), 404);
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
    "insert into services (organizer_id, name, slug, description, hourly_rate_pesos, thumbnail_media_id) values ($1, 'Beta Coordination', 'quote-coordination', 'Coordination', 1200, $2) returning id",
    [betaId, thumbnail.id],
  );
  const serviceId = service.rows[0].id;
  const pkg = await pool.query(
    "insert into packages (organizer_id, name, slug, max_guests, price, canvas, thumbnail_media_id) values ($1, 'Coordination package', 'quote-coordination-package', 100, 10000, $2::jsonb, $3) returning id",
    [
      betaId,
      JSON.stringify([
        {
          id: randomUUID(),
          title: "Included services",
          widgets: [
            {
              id: randomUUID(),
              type: "service",
              serviceId,
              x: 0,
              y: 0,
              w: 6,
              h: 4,
              markdown: "",
              mediaId: null,
              alt: "",
              caption: "",
              autoplay: false,
              serviceTerms: { includedHours: 3, hourlyRatePesos: 1200 },
            },
          ],
        },
      ]),
      cover.id,
    ],
  );
  const venue = await pool.query(
    "insert into venues (organizer_id, name, slug, fixed_price_pesos, published_at) values ($1, 'Social hall', 'quote-social-hall', 1000, now()) returning id",
    [betaId],
  );

  const submitted = await request(
    "/organizers/" + betaId + "/inquiries",
    buyer,
    {
      ...submission(),
      packageId: pkg.rows[0].id,
      requestedDays: [{ date: "2099-07-11" }, { date: "2099-07-12" }],
      venueId: venue.rows[0].id,
      venueMode: "catalog",
      services: [{ serviceId, requestedHours: 3 }],
    },
  );
  assert.equal(submitted.status, 201, await submitted.clone().text());
  const { inquiryId } = await submitted.json();

  async function scoped(
    segment: string,
    body: unknown | undefined,
    status: number,
  ) {
    const response = await app.request(
      "/v1/organizer-operations/inquiries/" + inquiryId + segment,
      {
        method: body ? "POST" : "GET",
        headers: {
          cookie: betaAdmin,
          "X-Organizer-Id": betaId,
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
    assert.equal(response.status, status, await response.clone().text());

    return response.json();
  }

  const { bookingRequest, catalogPreview } = await scoped("", undefined, 200);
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
  assert.equal(bookingRequest.inquiryDetails.venue.id, venue.rows[0].id);
  assert.equal(bookingRequest.requestedServices[0].hours, 3);
  assert.equal(bookingRequest.requestedServices[0].included, true);
  assert.equal(bookingRequest.requestedServices[0].offer, undefined);
  const conflict = await scoped(
    "/addons",
    {
      expectedBookingUpdatedAt: bookingRequest.updatedAt,
      serviceId,
      totalHours: 3,
      pricing: {
        hourlyRatePesos: 1200,
        fixedPricePesos: null,
        includedHours: null,
      },
    },
    409,
  );
  assert.match(conflict.error, /already included/);

  const workflow = await scoped("/workflow", undefined, 200);
  assert.deepEqual(
    workflow.days.map((day: { services: { serviceId: string }[] }) =>
      day.services.map((service) => service.serviceId),
    ),
    [[serviceId], [serviceId]],
  );
  const day = {
    date: workflow.days[0].date,
    startsAt: null,
    endsAt: null,
    venueId: null,
    venueName: null,
    venueDetails: null,
    setup: null,
    services: [],
  };
  const amended = await scoped(
    "/workflow",
    {
      requestId: randomUUID(),
      expectedRevision: workflow.revision,
      expectedBookingRevision: workflow.bookingRevision,
      action: { kind: "save_day", dayId: workflow.days[0].id, day },
    },
    200,
  );
  await scoped(
    "/workflow",
    {
      requestId: randomUUID(),
      expectedRevision: amended.revision,
      expectedBookingRevision: amended.bookingRevision,
      action: {
        kind: "save_day",
        dayId: null,
        day: {
          ...day,
          date: "2099-07-13",
          venueId: venue.rows[0].id,
          services: undefined,
        },
      },
    },
    200,
  );
  const saved = await scoped("/workflow", undefined, 200);
  assert.deepEqual(
    saved.days.map((day: { services: { serviceId: string }[] }) =>
      day.services.map((service) => service.serviceId),
    ),
    [[], [serviceId], [serviceId]],
  );
  const { preparation } = await scoped("/quotations/prepare", undefined, 200);
  assert.equal(
    preparation.items.filter(
      (item: { type: string }) => item.type === "package",
    ).length,
    1,
  );
  const { quotation } = await scoped(
    "/quotations/send",
    {
      requestId: randomUUID(),
      expectedBookingUpdatedAt: preparation.expectedBookingUpdatedAt,
      expectedScopeRevision: preparation.expectedScopeRevision,
      expectedPricingRevision: preparation.expectedPricingRevision,
      expectedPackageUpdatedAt: preparation.expectedPackageUpdatedAt,
      packageId: preparation.packageId,
      currentOffer: preparation.currentOffer,
      revisionReason: null,
      items: [],
    },
    200,
  );
  assert.equal(
    quotation.totalAmountMinor,
    1000000 +
      quotation.items.filter((item: { type: string }) => item.type === "venue")
        .length *
        100000,
  );
  assert.ok(
    quotation.scope.days.some(
      ({ venueId }: { venueId: string | null }) => venueId === venue.rows[0].id,
    ),
  );

  // A saved empty services list overrides the package inclusions on that day.
  let cleared = saved;

  for (const planned of saved.days) {
    cleared = await scoped(
      "/workflow",
      {
        requestId: randomUUID(),
        expectedRevision: cleared.revision,
        expectedBookingRevision: cleared.bookingRevision,
        action: {
          kind: "save_day",
          dayId: planned.id,
          day: {
            ...day,
            date: planned.date,
            startsAt: `${planned.date}T01:00:00Z`,
            endsAt: `${planned.date}T10:00:00Z`,
          },
        },
      },
      200,
    );
  }

  const reloaded = await scoped("/workflow", undefined, 200);
  assert.deepEqual(reloaded.submittedScope, workflow.submittedScope);
  assert.match(reloaded.submittedScope.venue, /Social hall/);
  assert.match(reloaded.submittedScope.services, /Beta Coordination/);
  assert.deepEqual(
    reloaded.checks.map(({ group }: { group: string }) => group),
    ["date_and_crew", "date_and_crew", "date_and_crew", "budget"],
  );
  assert.ok(
    reloaded.days.every(
      ({ services }: { services: unknown[] }) => !services.length,
    ),
  );

  const { preparation: revision } = await scoped(
    "/quotations/prepare",
    undefined,
    200,
  );
  assert.deepEqual(revision.dayBlockers, {});
  assert.deepEqual(revision.blockers, []);
  const { quotation: revised } = await scoped(
    "/quotations/send",
    {
      requestId: randomUUID(),
      expectedBookingUpdatedAt: revision.expectedBookingUpdatedAt,
      expectedScopeRevision: revision.expectedScopeRevision,
      expectedPricingRevision: revision.expectedPricingRevision,
      expectedPackageUpdatedAt: revision.expectedPackageUpdatedAt,
      packageId: revision.packageId,
      currentOffer: revision.currentOffer,
      revisionReason: "Remove day venue and services",
      items: [],
    },
    200,
  );
  assert.equal(revised.totalAmountMinor, 1000000);
  assert.ok(
    revised.scope.days.every(
      ({
        venueId,
        services,
      }: {
        venueId: string | null;
        services: unknown[];
      }) => venueId === null && services.length === 0,
    ),
  );
  const { quotations } = await scoped("/quotations", undefined, 200);
  assert.deepEqual(
    quotations.find(({ id }: { id: string }) => id === quotation.id).scope,
    quotation.scope,
  );

  await pool.query("update packages set archived_at = now() where id = $1", [
    pkg.rows[0].id,
  ]);
  const archived = await scoped("", undefined, 200);
  assert.equal(archived.catalogPreview.packagePhotoUrl, null);
  assert.equal(archived.catalogPreview.services[0].included, false);
  await scoped("/quotations/prepare", undefined, 409);
  const { package: replacement } = await scoped(
    "/custom-package",
    {
      expectedBookingUpdatedAt: cleared.bookingRevision,
      name: "Replacement proposal",
      maxGuests: 100,
      price: { kind: "fixed", currency: "PHP", amountMinor: 900000 },
    },
    200,
  );
  const next = await scoped("/quotations/prepare", undefined, 200);
  const savedProposal = await pool.query(
    "select organizer_id, published_at from packages where id = $1",
    [replacement.id],
  );
  assert.deepEqual(savedProposal.rows, [
    { organizer_id: betaId, published_at: null },
  ]);
  assert.equal(next.preparation.packageId, replacement.id);
  assert.equal(next.preparation.currentOffer.id, revised.id);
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
  const inquiry = await request(`/organizers/${organizer}/inquiries`, buyer, {
    ...submission(),
    requestedDays: [{ date: "2099-07-08" }, { date: "2099-07-09" }],
    dateFlexible: false,
    guestCount: 80,
    packageId: offerPackage,
  });
  assert.equal(inquiry.status, 201, await inquiry.clone().text());
  const { inquiryId, conversationId } = await inquiry.json();
  const path = "/v1/organizer-operations/inquiries/" + inquiryId;
  async function call(
    suffix: string,
    status: number,
    body?: unknown,
    cookie = alphaAdmin,
    organizerId = organizer,
  ) {
    const res = await app.request(path + suffix, {
      headers: {
        "X-Organizer-Id": organizerId,
        cookie,
        "Content-Type": "application/json",
      },
      method: body === undefined ? "GET" : "POST",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.equal(res.status, status, await res.clone().text());

    return res.json();
  }
  const initial = await call("/confirmation", 200);
  assert.deepEqual(Object.keys(initial).sort(), [
    "blockers",
    "brief",
    "budget",
    "canConfirm",
    "currentQuote",
    "dayCount",
    "readOnly",
  ]);
  assert.equal(initial.dayCount, 2);
  assert.equal(initial.readOnly, false);
  assert.equal(initial.canConfirm, false);
  assert.equal(initial.brief, null);
  assert.equal(initial.currentQuote, null);
  assert.equal(initial.budget.agreed, "15000 PHP");
  assert.equal(initial.budget.reviewed, false);

  await pool.query(
    `update organizers set confirmation_rule=jsonb_build_object(
      'authority','owner','evidencePrompt','Record the signed agreement reference',
      'revision',gen_random_uuid(),'updatedAt',now(),'updatedBy',m.user_id)
      from organizer_memberships m
      where organizers.id=$1 and m.organizer_id=organizers.id and m.role='owner'`,
    [organizer],
  );
  const savedDays = [
    {
      date: "2099-07-08",
      startTime: "2099-07-08T02:00:00.000Z",
      endTime: "2099-07-08T05:00:00.000Z",
    },
    {
      date: "2099-07-09",
      startTime: "2099-07-09T09:30:00.000Z",
      endTime: "2099-07-09T16:30:00.000Z",
    },
  ];

  const summarizeDays = (
    days: { date: string; startsAt: string; endsAt: string }[],
  ) =>
    days.map(({ date, startsAt, endsAt }) => ({
      date,
      startTime: startsAt,
      endTime: endsAt,
    }));

  let bookingRevision = (await call("", 200)).bookingRequest.updatedAt;

  for (const day of savedDays) {
    const response = await request(
      `/booking-requests/${inquiryId}/requested-days/${day.date}/times`,
      buyer,
      {
        expectedUpdatedAt: bookingRevision,
        startsAt: day.startTime,
        endsAt: day.endTime,
      },
      "PATCH",
    );
    assert.equal(response.status, 200, await response.clone().text());
    bookingRevision = (await response.json()).bookingRequest.updatedAt;
  }

  const { preparation: p } = await call("/quotations/prepare", 200);
  assert.deepEqual(summarizeDays(p.scope.days), savedDays);
  const base = {
    expectedBookingUpdatedAt: p.expectedBookingUpdatedAt,
    expectedPackageUpdatedAt: p.expectedPackageUpdatedAt,
    expectedScopeRevision: p.expectedScopeRevision,
    expectedPricingRevision: p.expectedPricingRevision,
    packageId: p.packageId,
    currentOffer: null,
    revisionReason: null,
    requestId: randomUUID(),
    items: [],
    terms: "Includes linens. Venue rental excluded.",
  };
  const { quotation: first } = await call("/quotations/send", 200, base);
  assert.equal(first.scope.guestCount, 80);
  assert.deepEqual(summarizeDays(first.scope.days), savedDays);
  const firstIssued = await call(
    "/confirmation",
    200,
    undefined,
    memberSystemAdmin,
  );
  assert.equal(firstIssued.currentQuote.id, first.id);
  const firstConfirmation = {
    quotationId: first.id,
    budgetRevision: firstIssued.budget.revision,
  };
  await call("/confirmation", 409, firstConfirmation, memberSystemAdmin);
  const firstReviewed = await call("/confirmation/budget", 200, {
    ...firstConfirmation,
    reviewed: true,
  });
  assert.equal(firstReviewed.budget.reviewed, true);
  assert.equal(firstReviewed.canConfirm, false);

  await pool.query("update packages set price = 18000 where id = $1", [
    offerPackage,
  ]);
  const repriced = await call("/confirmation", 200);
  assert.equal(repriced.currentQuote.totalMinor, first.totalAmountMinor);
  assert.deepEqual(repriced.budget, firstReviewed.budget);
  await call("/confirmation/budget", 200, {
    ...firstConfirmation,
    reviewed: true,
  });

  const { bookingRequest: beforeAgreement } = await call("", 200);
  const workflow = await call("/workflow", 200);
  await call("/workflow", 200, {
    requestId: randomUUID(),
    expectedRevision: workflow.revision,
    expectedBookingRevision: beforeAgreement.updatedAt,
    action: {
      kind: "record_agreement",
      scope: {
        guestCount: 100,
        budget: "20000 PHP",
        commitments: "Stage before doors open",
      },
    },
  });
  async function saveWorkflow(action: object) {
    const current = await call("/workflow", 200);

    return call("/workflow", 200, {
      requestId: randomUUID(),
      expectedRevision: current.revision,
      expectedBookingRevision: current.bookingRevision,
      action,
    });
  }
  const currentDays = (await call("/workflow", 200)).days;
  await saveWorkflow({ kind: "remove_day", dayId: currentDays[0].id });
  const keptDay = currentDays[1];
  await saveWorkflow({
    kind: "save_day",
    dayId: keptDay.id,
    day: {
      date: keptDay.date,
      startsAt: "2099-07-09T10:30:00.000Z",
      endsAt: keptDay.endsAt,
      venueId: null,
      venueName: "Garden",
      venueDetails: null,
      setup: "2–3 pm",
      services: [
        { serviceId: null, name: "Stage setup", hours: 2, notes: null },
      ],
    },
  });
  const { preparation: revision } = await call("/quotations/prepare", 200);
  const changedPlan = await call("/confirmation", 200);
  assert.equal(changedPlan.currentQuote, null);
  assert.equal(changedPlan.budget.agreed, "20000 PHP");
  assert.equal(changedPlan.budget.reviewed, false);
  assert.notEqual(changedPlan.budget.revision, repriced.budget.revision);
  const draftInput = {
    ...base,
    expectedBookingUpdatedAt: revision.expectedBookingUpdatedAt,
    expectedPackageUpdatedAt: revision.expectedPackageUpdatedAt,
    currentOffer: revision.currentOffer,
    expectedScopeRevision: revision.expectedScopeRevision,
    expectedPricingRevision: revision.expectedPricingRevision,

    revisionReason: "Confirmed guest count",
    expectedDraftRevision: null,
  };
  const { requestId: _requestId, ...draftBody } = draftInput;
  const { draft } = await call("/quotations/draft", 200, draftBody);
  await call("/quotations/draft", 409, draftBody);
  await call("/quotations/draft", 403, draftBody, buyer);

  for (const step of [
    {
      kind: "schedule_consultation",
      type: "visit",
      date: "2099-07-03",
      time: "10:00",
      location: "Venue entrance",
    },
    {
      kind: "record_consultation_outcome",
      decisions: "Review the loading bay.",
      nextAction: "Confirm venue access",
      dueOn: null,
    },
  ]) {
    const before = await call("/workflow", 200);
    await call("/workflow", 200, {
      expectedRevision: before.revision,
      expectedBookingRevision: before.bookingRevision,
      requestId: randomUUID(),
      action:
        step.kind === "record_consultation_outcome"
          ? { ...step, consultationId: before.consultations[0].id }
          : step,
    });
  }

  const reloadedDraft = await call("/quotations/prepare", 200);
  assert.equal(reloadedDraft.preparation.draft.revision, draft.revision);
  assert.equal((await call("/quotations", 200)).currentOffer.version, 1);
  assert.equal(
    (
      await pool.query(
        "select count(*)::int as n from messages where conversation_id=$1 and quotation_id is not null",
        [conversationId],
      )
    ).rows[0].n,
    1,
  );
  const stale = await call("/quotations/send", 409, {
    ...draftBody,
    requestId: randomUUID(),
    expectedDraftRevision: draft.revision,
    expectedScopeRevision: p.expectedScopeRevision,
    expectedPricingRevision: p.expectedPricingRevision,
  });
  assert.match(stale.error, /event scope changed/i);
  const afterRejection = (await call("/quotations/prepare", 200)).preparation;
  assert.deepEqual(afterRejection.currentOffer, revision.currentOffer);
  assert.equal(afterRejection.draft.revision, draft.revision);
  const afterHistory = await call("/quotations", 200);
  assert.deepEqual(afterHistory.quotations, [first]);
  assert.deepEqual(
    (
      await pool.query(
        "select quotation_id from messages where conversation_id=$1 and quotation_id is not null",
        [conversationId],
      )
    ).rows,
    [{ quotation_id: first.id }],
  );

  const { quotation: second } = await call("/quotations/send", 200, {
    ...base,
    expectedBookingUpdatedAt: revision.expectedBookingUpdatedAt,
    expectedPackageUpdatedAt: revision.expectedPackageUpdatedAt,
    expectedScopeRevision: revision.expectedScopeRevision,
    expectedPricingRevision: revision.expectedPricingRevision,
    expectedDraftRevision: draft.revision,
    requestId: randomUUID(),
    currentOffer: revision.currentOffer,
    revisionReason: "Confirmed guest count",
  });
  assert.equal(
    (await call("/quotations/prepare", 200)).preparation.draft,
    null,
  );
  assert.equal(second.scope.guestCount, 100);
  assert.equal(second.totalAmountMinor, first.totalAmountMinor);
  assert.deepEqual(summarizeDays(second.scope.days), [
    { ...savedDays[1], startTime: "2099-07-09T10:30:00.000Z" },
  ]);
  assert.equal(second.scope.days[0].setup, "2–3 pm");
  await call("/confirmation", 409, firstConfirmation);

  const undated = await call("/workflow", 200);
  assert.equal(undated.followUp.action, "Confirm venue access");
  assert.equal(undated.followUp.dueOn, null);
  assert.equal((await call("", 200)).attention.followUpDue, false);

  const newQuote = await call("/confirmation", 200);
  assert.equal(newQuote.currentQuote.id, second.id);
  assert.equal(newQuote.budget.reviewed, false);
  const confirmation = {
    quotationId: second.id,
    budgetRevision: newQuote.budget.revision,
  };
  const staleBudget = {
    ...confirmation,
    budgetRevision: firstConfirmation.budgetRevision,
  };
  const staleQuote = { ...confirmation, quotationId: first.id };

  for (const stale of [staleBudget, staleQuote]) {
    await call("/confirmation", 409, stale);
    await call("/confirmation/budget", 409, { ...stale, reviewed: true });
  }

  const review = { ...confirmation, reviewed: true };
  assert.equal(
    (await call("/confirmation/budget", 200, review, memberSystemAdmin))
      .canConfirm,
    false,
  );

  for (const group of inquiryDayCheckGroups) {
    const before = await call("/confirmation", 200);
    assert.equal(before.canConfirm, false);
    assert.ok(
      before.blockers.some(
        ({ kind, dayId }: { kind: string; dayId?: string }) =>
          kind === "day" && dayId === keptDay.id,
      ),
    );
    await saveWorkflow({
      kind: "record_check",
      group,
      status: "works",
      note: null,
      dayId: keptDay.id,
    });
  }

  const ready = await call("/confirmation", 200);
  assert.equal(ready.canConfirm, true);
  assert.deepEqual(ready.blockers, []);
  const cleared = await call("/confirmation/budget", 200, {
    ...review,
    reviewed: false,
  });
  assert.equal(cleared.budget.reviewed, false);
  assert.equal(cleared.canConfirm, false);
  await call("/confirmation", 409, confirmation);
  assert.equal(
    (await call("/confirmation/budget", 200, review)).canConfirm,
    true,
  );

  await call("/confirmation", 400, { quotationId: second.id });
  const { SMALL_JSON_BODY_LIMIT_BYTES } =
    await import("../src/constants/http.js");

  for (const [suffix, body] of [
    ["/confirmation", confirmation],
    ["/confirmation/budget", review],
  ] as const) {
    const json = JSON.stringify(body);
    const oversized = await app.request(path + suffix, {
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
  }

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
    for (const denial of [
      { cookie: buyer, status: 403 },
      { cookie: systemAdmin, status: 403 },
      { cookie: platformAdmin, status: 403 },
      { cookie: alphaAdmin, status: 403 },
      { cookie: betaAdmin, status: 404, workspace: betaId },
      { cookie: guestCookie, status: 401 },
    ]) {
      const { cookie, status, workspace } = denial;
      await call("/confirmation", status, undefined, cookie, workspace);
      await call("/confirmation", status, confirmation, cookie, workspace);
      await call("/confirmation/budget", status, review, cookie, workspace);
    }
  } finally {
    await pool.query(
      "update organizer_memberships set activated_at=now() where organizer_id=$1 and role='owner'",
      [organizer],
    );
  }

  const results = await Promise.all([
    call("/confirmation", 200, confirmation, memberSystemAdmin),
    call("/confirmation", 200, confirmation, memberSystemAdmin),
  ]);
  assert.deepEqual(results[0].brief, results[1].brief);
  assert.deepEqual(results[0].brief.quotation.scope, second.scope);
  assert.equal(results[0].brief.quotation.scope.terms, base.terms);
  const readback = await call("/confirmation", 200);
  assert.equal(readback.readOnly, true);
  assert.equal(readback.canConfirm, false);
  assert.equal(readback.currentQuote.id, second.id);
  assert.deepEqual(readback.brief, results[0].brief);
  assert.deepEqual(Object.keys(readback.brief).sort(), [
    "confirmedAt",
    "days",
    "quotation",
    "tasks",
    "timeZone",
  ]);
  assert.equal(readback.brief.timeZone, "Asia/Manila");
  assert.equal(readback.brief.days[0].id, keptDay.id);
  assert.equal(readback.brief.days[0].status, "scheduled");
  await call("/confirmation", 409, confirmation);
  await call("/confirmation", 409, staleQuote, memberSystemAdmin);
  await call("/confirmation", 409, staleBudget, memberSystemAdmin);
  await call("/confirmation/budget", 409, review);
  assert.deepEqual(results[0].brief.tasks, [
    { action: "Confirm venue access", dueOn: null },
  ]);
  assert.equal(
    (
      await pool.query(
        "select id from messages where conversation_id=$1 and inquiry_milestone='booking_confirmed'",
        [conversationId],
      )
    ).rowCount,
    1,
  );
  assert.deepEqual(
    (
      await pool.query(
        "select quotation_id, budget_revision, evidence from inquiry_event_briefs where booking_request_id=$1",
        [inquiryId],
      )
    ).rows,
    [
      {
        quotation_id: second.id,
        budget_revision: confirmation.budgetRevision,
        evidence: null,
      },
    ],
  );
  const mine = await request(
    "/messages/conversations/" + conversationId,
    buyer,
  );
  assert.equal(mine.status, 200);
  const visible = await mine.text();
  assert.match(visible, /Booking confirmed for quotation version 2/);
  assert.doesNotMatch(
    visible,
    /Confirm venue access|Record the signed agreement reference/,
  );
  const customerHistory = await request(
    `/booking-requests/${inquiryId}/quotations`,
    buyer,
  );
  assert.equal(customerHistory.status, 200);
  const customerQuotes = await customerHistory.json();
  assert.deepEqual(
    customerQuotes.quotations.map((quote: { scope: unknown }) => quote.scope),
    [second.scope, first.scope],
  );
  assert.doesNotMatch(
    JSON.stringify(customerQuotes),
    /Confirm venue access|Record the signed agreement reference/,
  );
  const history = await call("/quotations", 200);
  assert.equal(
    history.quotations.find((q: { version: number }) => q.version === 1).scope
      .guestCount,
    80,
  );
  const detail = await call("", 200);
  assert.equal(detail.bookingRequest.salesMilestone, "booking_confirmed");
  await call("/quotations/prepare", 409);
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

async function submitDeskInquiry(organizerId = alphaId, customer = buyer) {
  return expectDeskResponse(
    request(`/organizers/${organizerId}/inquiries`, customer, {
      ...submission(),
      notes: "Inquiry desk test",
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
  await pool.query(
    `with quote as (
       insert into quotations (booking_request_id, version, base_amount_minor, total_amount_minor, created_by, offered_package_id)
       select id, 1, 100, 100, customer_id, $3 from booking_requests where id = $1
       returning id
     )
     insert into inquiry_event_briefs (booking_request_id, organizer_id, quotation_id, confirmed_by, rule_snapshot, evidence)
     select $1, $2, quote.id, booking_requests.customer_id, '{}'::jsonb, 'Test confirmation'
     from quote join booking_requests on booking_requests.id = $1`,
    [inquiryId, alphaId, alphaPackageId],
  );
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
    "insert into services (organizer_id, name, slug, description, hourly_rate_pesos, archived_at, thumbnail_media_id) values ($1, 'Desk Styling', 'desk-styling', 'Styling reference', 1000, now(), $2) returning id",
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
    (await expectDeskResponse(desk(path))).bookingRequest.packageId,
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
       (organizer_id, customer_id, reference, event_type, submitted_at)
       values ($1, $2, 'BR-MESSAGES-DRAFT', 'Old draft event', null)
       returning id, reference`,
    [organizerId, customerId],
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
    `insert into services (organizer_id, name, slug, description)
       values ($1, 'Music', 'music', 'Music'), ($1, 'Styling', 'styling', 'Styling')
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
  const input = {
    ...submission(),
    conversationId: conversation.id,
    requestedDays: [],
    dateFlexible: true,
    datePreference: "Any Saturday",
    venueId: venue.id,
    venueMode: "catalog",
    services: [
      { serviceId: services[0].id, requestedHours: 2 },
      { serviceId: services[1].id },
    ],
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
        packageId: betaPackageId,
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
    reference: draft.reference,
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
  assert.equal(saved.inquiryDetails.venue.id, venue.id);
  assert.deepEqual(
    saved.requestedServices.map(({ hours }: { hours: number | null }) => hours),
    [2, null],
  );
  const desk = await app.request(
    `/v1/organizer-operations/inquiries/${draft.id}`,
    {
      headers: { cookie: betaAdmin, "X-Organizer-Id": organizerId },
    },
  );
  assert.equal(desk.status, 200);
  assert.deepEqual(
    (await desk.json()).bookingRequest.inquiryDetails,
    saved.inquiryDetails,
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
    requestedDays: [],
    dateFlexible: true,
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
  const invalidKey = randomUUID();
  const invalid = await request(path, buyer, {
    ...input,
    submissionKey: invalidKey,
    requestedDays: [{ ...input.requestedDays[0], packageId: betaPackageId }],
  });
  assert.equal(invalid.status, 404, await invalid.clone().text());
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
    `select d.id, d.event_date::text as date, d.guest_count, p.package_id,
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
        guest_count: 25,
        package_id: alphaPackageId,
        service_id: alphaServiceId,
        hours: "3",
      },
    ],
  );
  assert.equal(new Set(rows.rows.map((row) => row.id)).size, 2);
});

test("submission evidence fixes source across retries and scopes inquiry-only access", async () => {
  const base = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    contactName: "Evidence Buyer",
    phoneNumber: "+639171234567",
    timeZone: "Asia/Manila",
    requestedDays: [{ date: "2099-09-03", guestCount: 25 }],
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
