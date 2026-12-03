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
    "insert into organizers (id, slug, name) values ($1, 'alpha', 'Alpha Events'), ($2, 'beta', 'Beta Events')",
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
        "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, $3)",
        [membership.id, user.id, membership.role],
      );

    return `em_session=${token}`;
  }

  buyer = await session("Buyer", "customer", { id: alphaId, role: "customer" });
  stranger = await session("Stranger");
  alphaAdmin = await session("Alpha-admin", "customer", {
    id: alphaId,
    role: "admin",
  });
  betaAdmin = await session("Beta-admin", "customer", {
    id: betaId,
    role: "admin",
  });
  systemAdmin = await session("System-admin", "admin");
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
  assert.equal(alpha.items[0].price, 10000);

  const beta = await (await request("/organizers/beta/catalog")).json();
  assert.deepEqual(
    beta.items.map(({ slug }: { slug: string }) => slug),
    ["beta-exclusive", "celebration", "garden"],
  );
  assert.equal(beta.items[2].collection, "showcases");
  assert.equal((await request("/organizers/missing/catalog")).status, 404);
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
  assert.equal((await request(alphaPath, systemAdmin, selected)).status, 403);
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
  assert.deepEqual(
    memberships.organizers.map(({ id }: { id: string }) => id),
    [alphaId],
  );

  assert.equal((await request("/organizer-workspaces", buyer)).status, 403);
  assert.equal(
    (await request("/organizer-workspaces", systemAdmin)).status,
    403,
  );

  for (const cookie of [buyer, systemAdmin]) {
    assert.equal(
      (await request("/organizer-workspaces/alpha/conversations", cookie))
        .status,
      404,
    );
  }

  const alphaInboxPath = "/organizer-workspaces/alpha/conversations";
  const betaInboxPath = "/organizer-workspaces/beta/conversations";
  assert.equal((await request(alphaInboxPath)).status, 401);
  assert.equal((await request(betaInboxPath, alphaAdmin)).status, 404);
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
    404,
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
    404,
  );
  assert.equal(
    (await request("/admin/booking-requests/" + alpha.inquiryId, systemAdmin))
      .status,
    404,
  );
  assert.equal(
    (
      await request(
        "/admin/booking-requests/" + alpha.inquiryId + "/quotations",
        systemAdmin,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await request("/auth/realtime-token", systemAdmin, {
        conversationId: alpha.conversationId,
      })
    ).status,
    404,
  );
  assert.deepEqual(
    (await (await request("/admin/conversations", systemAdmin)).json())
      .conversations,
    [],
  );
  assert.deepEqual(
    (await (await request("/admin/booking-requests", systemAdmin)).json())
      .bookingRequests,
    [],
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
    0,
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

test("admin booking operations require organizer membership and stay separate from storefront inquiries", async () => {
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
  assert.equal((await request(bookingPath, systemAdmin)).status, 404);
  assert.equal(
    (await request(bookingPath + "/quotations", systemAdmin)).status,
    404,
  );
  assert.equal((await request(bookingPath, alphaAdmin)).status, 403);
  assert.equal(
    (
      await request(
        "/organizer-workspaces/alpha/inquiries/" + bookingRequest.id,
        alphaAdmin,
      )
    ).status,
    404,
  );

  const adminBookings = await (
    await request("/admin/booking-requests", memberSystemAdmin)
  ).json();
  assert.deepEqual(
    adminBookings.bookingRequests.map(({ id }: { id: string }) => id),
    [bookingRequest.id],
  );
  assert.equal((await request(bookingPath, memberSystemAdmin)).status, 200);
  const adminInbox = await (
    await request("/admin/conversations", memberSystemAdmin)
  ).json();
  assert.equal(adminInbox.conversations.length, 1);
  const [conversation] = adminInbox.conversations;
  assert.equal(conversation.bookingRequestId, bookingRequest.id);
  assert.equal(conversation.textOnly, false);
  const conversationPath = "/admin/conversations/" + conversation.id;
  assert.equal((await request(conversationPath, systemAdmin)).status, 404);
  assert.equal(
    (await request(conversationPath, memberSystemAdmin)).status,
    200,
  );
  assert.equal(
    (
      await request(
        "/organizer-workspaces/alpha/conversations/" + conversation.id,
        alphaAdmin,
      )
    ).status,
    404,
  );

  const eventDaysPath =
    "/admin/event-days?bookingRequestId=" + bookingRequest.id;
  assert.equal((await request(eventDaysPath, memberSystemAdmin)).status, 200);
  assert.equal((await request(eventDaysPath, systemAdmin)).status, 404);
});
