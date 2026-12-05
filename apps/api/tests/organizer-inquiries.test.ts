import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_organizers_test_${randomUUID().replaceAll("-", "")}`;

const alphaId = "00000000-0000-4000-8000-000000000001";

const betaId = randomUUID();

let maintenance: Pool;
let pool: Pool;
let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let buyer: string;
let stranger: string;
let alphaAdmin: string;
let betaAdmin: string;
let systemAdmin: string;
let memberSystemAdmin: string;
let platformAdmin: string;
let alphaPackageId: string;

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
    "insert into packages (organizer_id, name, slug, max_guests, price) values ($1, 'Alpha Package', 'celebration', 50, 10000) returning id",
    [alphaId],
  );
  alphaPackageId = alphaPackage.rows[0].id;
  await pool.query(
    `insert into packages (organizer_id, name, slug, max_guests, price, published_at, archived_at)
     values ($1, 'Archived', 'archived', 50, 10000, now(), now()),
       ($2, 'Beta Package', 'celebration', 80, 20000, now(), null),
       ($2, 'Beta Exclusive', 'beta-exclusive', 80, 20000, now(), null)`,
    [alphaId, betaId],
  );
  await pool.query(
    "insert into services (organizer_id, name, slug, description, hourly_rate_pesos) values ($1, 'Alpha Florals', 'florals', 'Fresh flowers', 1000)",
    [alphaId],
  );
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
         values ($1, $2, $3, case when $3 = 'owner' then now() end)`,
        [membership.id, user.id, membership.role],
      );

    return `em_session=${token}`;
  }

  buyer = await session("Buyer", "customer", { id: alphaId, role: "customer" });
  stranger = await session("Stranger");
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
  requestId: randomUUID(),
  eventType: "Anniversary",
  contactName: "Test Buyer",
  phoneNumber: "09171234567",
  timeZone: "Asia/Manila",
  requestedDays: [{ date: "2099-07-08" }],
  preferredLocation: "Davao",
  guestCount: 55,
  budget: "15000 PHP",
  details: "Garden setup",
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
    (await request("/organizers/private/inquiries", buyer, submission()))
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
    listing: { collection: "packages", slug: "celebration" },
  };
  const alphaPath = "/organizers/alpha/inquiries";
  const betaPath = "/organizers/beta/inquiries";

  assert.equal((await request(alphaPath, undefined, selected)).status, 401);
  assert.equal((await request(alphaPath, platformAdmin, selected)).status, 403);
  assert.equal(
    (
      await request(alphaPath, buyer, {
        ...data,
        listing: { collection: "packages", slug: "beta-exclusive" },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(alphaPath, buyer, {
        ...data,
        listing: { collection: "packages", slug: "archived" },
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
      where b.storefront_request_id = $1 and b.organizer_id = $2`,
    [data.requestId, alphaId],
  );
  assert.equal(rows.length, 1);
  assert.match(rows[0].reference, /^BR-[A-F0-9-]{36}$/);
  assert.deepEqual([rows[0].statuses, rows[0].messages], [1, 1]);

  const betaResponse = await request(betaPath, buyer, data);
  assert.equal(betaResponse.status, 201, await betaResponse.clone().text());
  const beta = await betaResponse.json();
  assert.notEqual(beta.inquiryId, alpha.inquiryId);

  const serviceResponse = await request(alphaPath, buyer, {
    ...submission(),
    listing: { collection: "services", slug: "florals" },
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

  assert.equal((await request("/organizer-workspaces", buyer)).status, 403);
  assert.equal(
    (await request("/organizer-workspaces", systemAdmin)).status,
    403,
  );

  for (const cookie of [buyer, systemAdmin]) {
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
  assert.equal(alphaBooking.outOfRange, true);
  assert.equal(alphaBooking.status, "under_review");
  assert.equal(alphaBooking.budget, "15000 PHP");
  const { bookingRequest: betaBooking } = await (
    await request(betaBookingPath, betaAdmin)
  ).json();
  assert.equal(betaBooking.packageId, null);
  assert.equal(betaBooking.specialRequests, "Garden setup");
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
  assert.equal(customerThread.conversation.textOnly, true);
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
    5,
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
  assert.ok(paths["/v1/organizers/{slug}/inquiries"].post);
  assert.ok(
    paths["/v1/organizer-workspaces/{slug}/conversations/{id}/messages"].post,
  );
});

test("ordinary bookings remain scoped to their organizer in multi-organizer mode", async () => {
  const {
    requestId: _requestId,
    preferredLocation,
    details,
    budget: _budget,
    ...fields
  } = submission();
  const created = await request("/booking-requests", buyer, {
    ...fields,
    durationMode: "one_day",
    preferredVenueLocation: preferredLocation,
    specialRequests: details,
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
});
