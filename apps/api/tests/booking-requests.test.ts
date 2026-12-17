import type {
  BookingDraftPatch,
  ReviewedBookingService,
} from "@event-management/contracts/booking-draft";
import { serviceById, submittedInquiry } from "./helpers/submitted-inquiry.js";
import { grantLegacyAdmin } from "./helpers/legacy-admin-fixture.js";
import {
  provisionTestOrganizer,
  testOrganizerId,
  testOrganizerOptions,
} from "./helpers/test-organizer.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_booking_test_${randomUUID().replaceAll("-", "")}`;

let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let admin: Pool;
let pool: Pool;
let adminCookie: string;
let superAdminCookie: string;
let customerCookie: string;
let otherCustomerCookie: string;
let customerId: string;
let otherCustomerId: string;

before(async () => {
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
    "Tests require local PostgreSQL",
  );
  const connection = {
    host: process.env.DB_HOST ?? "localhost",
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  admin = new Pool({ ...connection, database: process.env.DB_NAME });
  await admin.query(`CREATE DATABASE "${database}"`);
  pool = new Pool({ ...connection, database, options: testOrganizerOptions });
  const root = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(root, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    await pool.query(
      await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
    );
  }

  await provisionTestOrganizer(pool);
  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));

  async function session(role: string, name: string) {
    const token = randomUUID();
    const user = await db
      .insertInto("users")
      .values({
        email: `${role}-${randomUUID()}@example.test`,
        display_name: name,
        password_hash: "unused",
        role,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("sessions")
      .values({
        user_id: user.id,
        token_hash: hashSessionToken(token),
        expires_at: new Date(Date.now() + 3600000),
      })
      .execute();

    if (role === "admin") await grantLegacyAdmin(pool, user.id);

    return { cookie: `em_session=${token}`, id: user.id };
  }

  ({ cookie: adminCookie } = await session("admin", "Admin Person"));
  ({ cookie: superAdminCookie } = await session(
    "super_admin",
    "Platform Admin",
  ));
  const customer = await session("customer", "Customer One");
  customerCookie = customer.cookie;
  customerId = customer.id;
  const other = await session("customer", "Customer Two");
  otherCustomerCookie = other.cookie;
  otherCustomerId = other.id;
});

after(async () => {
  await db?.destroy();
  await pool?.end();

  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});

function call(path: string, method = "GET", body?: unknown, cookie?: string) {
  return app.request(`/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function read(response: Response, status: number): Promise<any> {
  assert.equal(response.status, status, await response.clone().text());

  return response.status === 204 ? null : response.json();
}

test("requests enforce roles, published package availability, current package details, ownership and status history", async () => {
  const pkg = await db
    .insertInto("packages")
    .values({
      name: "Garden",
      slug: "garden",
      max_guests: 100,
      price: 150_000,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  let input = {
    packageId: pkg.id,
    packageUpdatedAt: pkg.updated_at.toISOString(),
    eventType: "Wedding",
    requestedDays: [{ date: "2099-01-02" }],
    timeZone: "Asia/Manila",
    guestCount: 120,
    contactName: "Customer",
    phoneNumber: "09123456789",
    specialRequests: "Music",
  };
  await read(await call("/booking-requests", "POST", input), 401);
  await read(
    await call("/booking-requests", "POST", input, superAdminCookie),
    403,
  );
  await read(
    await call("/admin/booking-requests", "GET", undefined, customerCookie),
    403,
  );

  for (const preferredDate of [
    "2020-01-01",
    "2027-02-29",
    "0000-01-01",
    "2099-13-01",
    "01-02-2099",
  ])
    await read(
      await call(
        "/booking-requests",
        "POST",
        { ...input, requestedDays: [{ date: preferredDate }] },
        customerCookie,
      ),
      400,
    );

  await read(
    await call(
      "/booking-requests",
      "POST",
      { ...input, estimatedDuration: "3_hours" },
      customerCookie,
    ),
    400,
  );
  await read(
    await call(
      "/booking-requests",
      "POST",
      { ...input, contactName: " " },
      customerCookie,
    ),
    400,
  );
  await read(
    await call(
      "/booking-requests",
      "POST",
      { ...input, timeZone: "Wrong/Zone" },
      customerCookie,
    ),
    400,
  );
  await read(
    await call(
      "/booking-requests",
      "POST",
      { ...input, packageId: randomUUID() },
      customerCookie,
    ),
    409,
  );
  await read(
    await call(
      "/booking-requests",
      "POST",
      { ...input, packageUpdatedAt: "2000-01-01T00:00:00.000Z" },
      customerCookie,
    ),
    409,
  );
  const { packageUpdatedAt: _packageUpdatedAt, ...withoutPackageUpdatedAt } =
    input;
  const withoutTimestamp = (
    await read(
      await call(
        "/booking-requests",
        "POST",
        withoutPackageUpdatedAt,
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
  assert.equal(withoutTimestamp.packageName, "Garden");
  assert.deepEqual(withoutTimestamp.packagePrice, {
    kind: "fixed",
    currency: "PHP",
    amountMinor: 15_000_000,
  });
  assert.equal(withoutTimestamp.packageMaxGuests, 100);
  const customerProfile = await read(
    await call("/me", "GET", undefined, otherCustomerCookie),
    200,
  );
  assert.equal(customerProfile.role, "customer");
  assert.equal("staffRole" in customerProfile, false);

  for (const path of [
    "/admin/users",
    "/admin/conversations",
    "/admin/packages",
    "/admin/services",
  ])
    await read(await call(path, "GET", undefined, otherCustomerCookie), 403);

  for (const path of [
    "/admin/packages",
    "/admin/services",
    "/admin/conversations",
  ])
    await read(await call(path, "POST", {}, otherCustomerCookie), 403);

  await read(
    await call(
      `/admin/packages/${pkg.id}`,
      "GET",
      undefined,
      otherCustomerCookie,
    ),
    403,
  );
  await read(
    await call(
      `/admin/services/${randomUUID()}`,
      "GET",
      undefined,
      otherCustomerCookie,
    ),
    403,
  );
  await read(
    await call("/packages", "GET", undefined, otherCustomerCookie),
    200,
  );
  await read(
    await call("/services", "GET", undefined, otherCustomerCookie),
    200,
  );
  const created = (
    await read(
      await call("/booking-requests", "POST", input, customerCookie),
      201,
    )
  ).bookingRequest;
  assert.deepEqual(
    created.inquiryDetails,
    submittedInquiry({
      package: { id: pkg.id, name: pkg.name },
      guestCount: input.guestCount,
      notes: input.specialRequests,
    }),
  );
  assert.deepEqual(created.agreedDetails, {});
  assert.equal(created.resolvedDetails.guestCount, input.guestCount);
  assert.equal(created.eventDays[0].date, input.requestedDays[0]!.date);
  assert.equal(created.durationHours, null);

  for (const retired of [
    "preferredDate",
    "estimatedDuration",
    "estimatedDurationDays",
    "startsAt",
    "endsAt",
    "contactName",
    "phoneNumber",
    "guestCount",
    "preferredVenueLocation",
    "specialRequests",
    "budget",
    "outOfRange",
  ])
    assert.equal(retired in created, false, retired);

  const persisted = await db
    .selectFrom("booking_requests")
    .select(["inquiry_details", "agreed_details"])
    .where("id", "=", created.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(persisted.inquiry_details, created.inquiryDetails);
  assert.deepEqual(persisted.agreed_details, {});
  assert.deepEqual(created.requestedDays, [
    {
      date: "2099-01-02",
      startsAt: null,
      endsAt: null,
      id: created.eventDays[0].id,
    },
  ]);
  assert.equal(created.durationMode, "one_day");
  assert.equal(created.requestedDayCount, 1);
  assert.equal(created.packageName, "Garden");
  assert.deepEqual(created.packagePrice, {
    kind: "fixed",
    currency: "PHP",
    amountMinor: 15_000_000,
  });
  assert.equal(created.packageMaxGuests, 100);
  assert.equal("packageVersionId" in created, false);
  const columns = await pool.query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'booking_requests'",
  );
  assert.deepEqual(columns.rows.map(({ column_name }) => column_name).sort(), [
    "agreed_details",
    "created_at",
    "customer_id",
    "dates_are_alternatives",
    "event_type",
    "id",
    "inquiry_details",
    "organizer_id",
    "package_id",
    "reference",
    "status",
    "submission_key",
    "submitted_at",
    "time_zone",
    "updated_at",
    "venue_id",
  ]);
  const atMaximum = (
    await read(
      await call(
        "/booking-requests",
        "POST",
        { ...input, guestCount: 100 },
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
  const belowPreviousMinimum = (
    await read(
      await call(
        "/booking-requests",
        "POST",
        { ...input, guestCount: 1 },
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
  assert.equal(atMaximum.exceedsGuestCapacity, false);
  assert.equal(belowPreviousMinimum.exceedsGuestCapacity, false);
  const { guestCount: _guestCount, ...withoutGuestCount } = input;
  const unknownGuests = (
    await read(
      await call(
        "/booking-requests",
        "POST",
        withoutGuestCount,
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
  assert.equal(unknownGuests.inquiryDetails.guestCount, null);
  assert.equal(unknownGuests.exceedsGuestCapacity, false);

  await read(
    await call(
      "/booking-requests",
      "POST",
      {
        ...input,
        requestedDays: [input.requestedDays[0], input.requestedDays[0]],
      },
      customerCookie,
    ),
    400,
  );

  await read(
    await call(
      "/booking-requests",
      "POST",
      { ...input, durationMode: "multi_day" },
      customerCookie,
    ),
    400,
  );

  for (const forbidden of [
    { startsAt: "2099-01-02T00:00:00Z" },
    { eventDayId: randomUUID() },
  ]) {
    await read(
      await call(
        "/booking-requests",
        "POST",
        { ...input, requestedDays: [{ date: "2099-01-02", ...forbidden }] },
        customerCookie,
      ),
      400,
    );
  }

  const detail = (
    await read(
      await call(
        `/booking-requests/${created.id}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.deepEqual(detail, created);
  assert.deepEqual(
    (
      await read(
        await call(
          `/admin/booking-requests/${created.id}`,
          "GET",
          undefined,
          adminCookie,
        ),
        200,
      )
    ).bookingRequest,
    created,
  );
  await read(
    await call(
      `/admin/booking-requests/${created.id}`,
      "GET",
      undefined,
      otherCustomerCookie,
    ),
    403,
  );
  await read(await call(`/booking-requests/${created.id}`, "GET"), 401);
  await read(
    await call(
      `/booking-requests/${created.id}`,
      "GET",
      undefined,
      otherCustomerCookie,
    ),
    404,
  );
  await read(
    await call(
      `/booking-requests/${created.id}`,
      "GET",
      undefined,
      adminCookie,
    ),
    404,
  );
  await read(
    await call(
      `/admin/booking-requests/${created.id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    403,
  );
  await read(
    await call(
      `/booking-requests/${randomUUID()}`,
      "GET",
      undefined,
      customerCookie,
    ),
    404,
  );
  await read(
    await call(
      `/admin/booking-requests/${randomUUID()}`,
      "GET",
      undefined,
      adminCookie,
    ),
    404,
  );
  await read(
    await call(`/booking-requests/invalid`, "GET", undefined, customerCookie),
    400,
  );
  assert.equal(created.customerId, customerId);
  assert.equal(created.exceedsGuestCapacity, true);
  assert.equal(created.status, "under_review");
  assert.equal("statusHistory" in created, false);
  assert.equal(
    (
      await read(
        await call(
          `/booking-requests/${created.id}/status-history`,
          "GET",
          undefined,
          customerCookie,
        ),
        200,
      )
    ).history.length,
    1,
  );
  const linkedConversation = await db
    .selectFrom("conversations")
    .selectAll()
    .where("booking_request_id", "=", created.id)
    .executeTakeFirst();
  assert.ok(linkedConversation);
  assert.equal(linkedConversation.customer_id, customerId);
  assert.equal("status" in linkedConversation, false);
  assert.equal("event_starts_at" in linkedConversation, false);
  assert.equal("event_ends_at" in linkedConversation, false);
  assert.equal("guest_count" in linkedConversation, false);

  const linkedAdminConversation = (
    await read(
      await call("/admin/conversations", "GET", undefined, adminCookie),
      200,
    )
  ).conversations.find(
    (conversation: any) => conversation.bookingRequestId === created.id,
  );

  assert.ok(linkedAdminConversation);
  assert.equal(linkedAdminConversation.packageId, pkg.id);
  assert.equal(linkedAdminConversation.packageName, "Garden");
  assert.equal(linkedAdminConversation.eventType, "Wedding");
  assert.equal(linkedAdminConversation.guestCount, 120);
  assert.equal(linkedAdminConversation.eventStartsAt, null);
  assert.equal(linkedAdminConversation.eventEndsAt, null);
  assert.deepEqual(
    (
      await read(
        await call(
          "/booking-requests/mine",
          "GET",
          undefined,
          otherCustomerCookie,
        ),
        200,
      )
    ).bookingRequests,
    [],
  );
  assert.ok(
    (
      await read(
        await call("/booking-requests/mine", "GET", undefined, customerCookie),
        200,
      )
    ).bookingRequests.some((request: any) => request.id === created.id),
  );
  const adminRequests = (
    await read(
      await call("/admin/booking-requests", "GET", undefined, adminCookie),
      200,
    )
  ).bookingRequests;
  assert.ok(adminRequests.some((row: any) => row.id === created.id));
  await read(
    await call(
      "/admin/booking-requests",
      "GET",
      undefined,
      otherCustomerCookie,
    ),
    403,
  );
  await read(
    await call(
      `/admin/booking-requests/${created.id}/status`,
      "PATCH",
      { status: "accepted" },
      otherCustomerCookie,
    ),
    403,
  );
  await read(
    await call(
      `/admin/booking-requests/${created.id}/status`,
      "PATCH",
      { status: "confirmed" },
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      `/admin/booking-requests/${created.id}/status`,
      "PATCH",
      { status: "accepted" },
      customerCookie,
    ),
    403,
  );
  const updated = (
    await read(
      await call(
        `/admin/booking-requests/${created.id}/status`,
        "PATCH",
        { status: "needs_details", reason: "Please clarify" },
        adminCookie,
      ),
      200,
    )
  ).bookingRequest;
  const customerHistory = (
    await read(
      await call(
        `/booking-requests/${created.id}/status-history`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).history;
  assert.deepEqual(
    customerHistory,
    (
      await read(
        await call(
          `/admin/booking-requests/${created.id}/status-history`,
          "GET",
          undefined,
          adminCookie,
        ),
        200,
      )
    ).history,
  );
  assert.equal(updated.status, "needs_details");
  assert.equal(customerHistory[1].reason, "Please clarify");
  const { rows } = await pool.query<{ recorded_after_update: boolean }>(
    `SELECT history.created_at >= booking.updated_at AS recorded_after_update
     FROM booking_request_status_history AS history
     JOIN booking_requests AS booking ON booking.id = history.booking_request_id
     WHERE history.id = $1`,
    [customerHistory[1].id],
  );
  assert.equal(rows[0]?.recorded_after_update, true);

  for (const status of ["needs_details", "declined", "cancelled"])
    await read(
      await call(
        `/admin/booking-requests/${created.id}/status`,
        "PATCH",
        { status, reason: "  " },
        adminCookie,
      ),
      400,
    );

  await read(
    await call(
      `/admin/booking-requests/${created.id}/status`,
      "PATCH",
      { status: "declined", reason: "Unavailable" },
      adminCookie,
    ),
    200,
  );
  await read(
    await call(
      `/booking-requests/${created.id}/cancel`,
      "PATCH",
      { reason: "Change of plans" },
      customerCookie,
    ),
    409,
  );
  const another = (
    await read(
      await call("/booking-requests", "POST", input, customerCookie),
      201,
    )
  ).bookingRequest;
  assert.equal(another.durationHours, null);
  await read(
    await call(
      `/booking-requests/${another.id}/cancel`,
      "PATCH",
      { reason: "Change of plans" },
      otherCustomerCookie,
    ),
    404,
  );
  await read(
    await call(
      `/booking-requests/${another.id}/cancel`,
      "PATCH",
      { reason: "Change of plans" },
      adminCookie,
    ),
    404,
  );
  await read(
    await call(
      `/booking-requests/${another.id}/cancel`,
      "PATCH",
      { reason: "Change of plans" },
      superAdminCookie,
    ),
    403,
  );
  await read(
    await call(`/booking-requests/${another.id}/cancel`, "PATCH", {
      reason: "Change of plans",
    }),
    401,
  );
  await read(
    await call(
      `/booking-requests/${another.id}/cancel`,
      "PATCH",
      {},
      customerCookie,
    ),
    400,
  );
  await read(
    await call(
      `/booking-requests/${another.id}/cancel`,
      "PATCH",
      { reason: "  " },
      customerCookie,
    ),
    400,
  );
  await read(
    await call(
      `/admin/booking-requests/${another.id}/status`,
      "PATCH",
      { status: "accepted" },
      adminCookie,
    ),
    200,
  );
  const cancelled = (
    await read(
      await call(
        `/booking-requests/${another.id}/cancel`,
        "PATCH",
        { reason: "Change of plans" },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(cancelled.status, "cancelled");
  const cancelledHistory = (
    await read(
      await call(
        `/booking-requests/${another.id}/status-history`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).history;
  assert.equal(cancelledHistory.at(-1).reason, "Change of plans");
  assert.equal(cancelledHistory.at(-1).changedBy, customerId);
  await read(
    await call(
      `/booking-requests/${another.id}/cancel`,
      "PATCH",
      { reason: "Change of plans" },
      customerCookie,
    ),
    409,
  );
  await read(
    await call(
      `/admin/booking-requests/${created.id}/status`,
      "PATCH",
      { status: "accepted" },
      adminCookie,
    ),
    409,
  );
  const todayInManila = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const todayRequest = (
    await read(
      await call(
        "/booking-requests",
        "POST",
        { ...input, requestedDays: [{ date: todayInManila }] },
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
  assert.equal(todayRequest.requestedDays[0].date, todayInManila);
  assert.equal(todayRequest.durationHours, null);
  const updatedPackage = await db
    .updateTable("packages")
    .set({
      name: "Updated Garden",
      max_guests: 200,
      price: 200_000,
      updated_at: new Date(),
    })
    .where("id", "=", pkg.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  const currentPackage = (
    await read(
      await call(
        `/booking-requests/${created.id}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(currentPackage.packageName, "Updated Garden");
  assert.deepEqual(currentPackage.packagePrice, {
    kind: "fixed",
    currency: "PHP",
    amountMinor: 20_000_000,
  });
  assert.equal(currentPackage.packageMaxGuests, 200);
  assert.equal(currentPackage.exceedsGuestCapacity, false);
  assert.deepEqual(currentPackage.inquiryDetails, created.inquiryDetails);
  const renamedConversation = (
    await read(
      await call(
        `/admin/conversations/${linkedConversation.id}`,
        "GET",
        undefined,
        adminCookie,
      ),
      200,
    )
  ).conversation;
  assert.equal(renamedConversation.packageName, "Updated Garden");
  await read(
    await call("/booking-requests", "POST", input, customerCookie),
    409,
  );
  input = {
    ...input,
    packageUpdatedAt: updatedPackage.updated_at.toISOString(),
  };
  await db
    .updateTable("packages")
    .set({ archived_at: new Date() })
    .where("id", "=", pkg.id)
    .execute();
  await read(
    await call("/booking-requests", "POST", input, customerCookie),
    409,
  );
  const list = (
    await read(
      await call("/admin/booking-requests", "GET", undefined, adminCookie),
      200,
    )
  ).bookingRequests;

  const original = list.find((item: any) => item.id === created.id);

  assert.equal(original.packageName, "Updated Garden");
  assert.deepEqual(original.packagePrice, {
    kind: "fixed",
    currency: "PHP",
    amountMinor: 20_000_000,
  });
  assert.equal(original.packageMaxGuests, 200);
  assert.equal("packageVersionId" in original, false);
  assert.equal("statusHistory" in original, false);
  assert.equal(
    (
      await read(
        await call(
          `/admin/booking-requests/${created.id}/status-history`,
          "GET",
          undefined,
          adminCookie,
        ),
        200,
      )
    ).history.length,
    3,
  );
  const spec: any = await (await app.request("/openapi.json")).json();
  const customerHistoryRoute =
    spec.paths["/v1/booking-requests/{id}/status-history"].get;
  const adminHistoryRoute =
    spec.paths["/v1/admin/booking-requests/{id}/status-history"].get;

  const isOrderParameter = (param: { name: string }) => param.name === "order";

  assert.ok(adminHistoryRoute.parameters.some(isOrderParameter));
  assert.equal(customerHistoryRoute.parameters.some(isOrderParameter), false);
  assert.ok(spec.paths["/v1/booking-requests/{id}"].get);
  assert.ok(
    spec.paths["/v1/booking-requests/{id}/requested-days/{date}/times"].patch,
  );
  assert.ok(spec.paths["/v1/admin/booking-requests/{id}"].get);
  const requestSchema =
    spec.paths["/v1/booking-requests"].post.requestBody.content[
      "application/json"
    ].schema;
  assert.ok(requestSchema.required.includes("requestedDays"));
  assert.ok(!("durationMode" in requestSchema.properties));
  assert.ok("dateFlexible" in requestSchema.properties);
  assert.ok("datePreference" in requestSchema.properties);
  assert.ok(!requestSchema.required.includes("guestCount"));
  assert.ok(!requestSchema.required.includes("startsAt"));
  assert.ok(!("packageVersionId" in requestSchema.properties));
  assert.ok("packageUpdatedAt" in requestSchema.properties);
  assert.ok(spec.paths["/v1/booking-requests"].post);
  assert.ok(spec.paths["/v1/booking-requests/{id}/cancel"].patch);
  assert.ok(spec.paths["/v1/admin/booking-requests/{id}/status"].patch);
});

test("admin request filters, cursor pages and calendar counts use preferred dates", async () => {
  const packageId = (
    await pool.query(
      "INSERT INTO packages (slug, name, max_guests, price) VALUES ('filter-fixture', 'Filter fixture', 100, 1000) RETURNING id",
    )
  ).rows[0].id;
  const ids = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ]
    .sort()
    .reverse();
  const rows = [
    [ids[0], "2098-02-02", "under_review"],
    [ids[1], "2098-02-02", "under_review"],
    [ids[2], "2098-02-03", "under_review"],
    [ids[3], "2098-02-02", "accepted"],
    [ids[4], "2098-03-01", "under_review"],
  ];

  const details = submittedInquiry({
    package: { id: packageId, name: "Filter fixture" },
    guestCount: 20,
  });

  for (const [id, date, status] of rows) {
    await pool.query(
      `INSERT INTO booking_requests (id, reference, customer_id, package_id, event_type, time_zone, inquiry_details, status, submitted_at)
      VALUES ($1, $2, $3, $4, 'Wedding', 'Asia/Manila', $5, $6, '2098-01-01T00:00:00.123456Z')`,
      [id, `TEST-${id}`, customerId, packageId, details, status],
    );
    await pool.query(
      "INSERT INTO event_days (booking_request_id, day, status) VALUES ($1, $2, 'requested')",
      [id, date],
    );
  }

  const base =
    "/admin/booking-requests?status=under_review&preferredDate=2098-02-02&limit=1";
  const first = await read(
    await call(base, "GET", undefined, adminCookie),
    200,
  );
  const second = await read(
    await call(
      `${base}&cursor=${first.nextCursor}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(
    [first.bookingRequests[0].id, second.bookingRequests[0].id],
    ids.slice(0, 2),
  );
  assert.equal(second.nextCursor, null);
  const calendar = await read(
    await call(
      "/admin/booking-requests/calendar?month=2098-02&status=under_review",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(calendar.dailyCounts, [
    { preferredDate: "2098-02-02", count: 2 },
    { preferredDate: "2098-02-03", count: 1 },
  ]);
  const all = await read(
    await call(
      "/admin/booking-requests/calendar?month=2098-02",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(all.dailyCounts, [
    { preferredDate: "2098-02-02", count: 3 },
    { preferredDate: "2098-02-03", count: 1 },
  ]);

  for (const path of [
    "/admin/booking-requests?limit=51",
    "/admin/booking-requests?status=unknown",
    "/admin/booking-requests?preferredDate=2098-02-30",
    "/admin/booking-requests?cursor=bad",
    "/admin/booking-requests/calendar?month=2098-13",
  ])
    await read(await call(path, "GET", undefined, adminCookie), 400);

  await read(
    await call(
      "/admin/booking-requests/calendar?month=2098-02",
      "GET",
      undefined,
      customerCookie,
    ),
    403,
  );
  const spec: any = await (await app.request("/openapi.json")).json();
  assert.ok(spec.paths["/v1/admin/booking-requests/calendar"].get);
});

test("booking request pagination crosses the 50-item boundary without duplicates", async () => {
  const packageId = (
    await pool.query(
      "INSERT INTO packages (slug, name, max_guests, price) VALUES ('pagination-fixture', 'Pagination fixture', 100, 1000) RETURNING id",
    )
  ).rows[0].id;
  const details = submittedInquiry({
    package: { id: packageId, name: "Pagination fixture" },
    guestCount: 20,
  });
  await pool.query(
    `WITH bookings AS (
      INSERT INTO booking_requests (reference, customer_id, package_id, event_type, time_zone, inquiry_details, status, submitted_at)
      SELECT 'PAGE-' || n, $1, $2, 'Wedding', 'Asia/Manila', $3, 'under_review',
        '2097-01-01T00:00:00.123000Z'::timestamptz + (n / 4) * interval '1 microsecond'
      FROM generate_series(1, 53) AS n
      RETURNING id
    )
    INSERT INTO event_days (booking_request_id, day, status)
    SELECT id, day, 'requested' FROM bookings
    CROSS JOIN (VALUES (date '2097-05-11'), (date '2097-05-12')) AS dates(day)`,
    [customerId, packageId, details],
  );

  const expected = (
    await pool.query(
      "SELECT id FROM booking_requests WHERE package_id = $1 ORDER BY submitted_at DESC, id DESC",
      [packageId],
    )
  ).rows.map((row) => row.id);

  await assert.rejects(
    pool.query(
      "INSERT INTO event_days (booking_request_id, day, status) VALUES ($1, '2097-05-12', 'requested')",
      [expected[0]],
    ),
    { code: "23505" },
  );
  const base =
    "/admin/booking-requests?status=under_review&preferredDate=2097-05-12&limit=50";
  const first = await read(
    await call(base, "GET", undefined, adminCookie),
    200,
  );
  assert.equal(first.bookingRequests.length, 50);
  assert.ok(first.nextCursor);
  const second = await read(
    await call(
      `${base}&cursor=${first.nextCursor}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(second.bookingRequests.length, 3);
  assert.equal(second.nextCursor, null);
  await read(
    await call(
      `/admin/booking-requests?status=accepted&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      `/booking-requests/mine?cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      customerCookie,
    ),
    400,
  );
  const mine = await read(
    await call(
      "/booking-requests/mine?limit=1",
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.ok(mine.nextCursor);
  await read(
    await call(
      `/booking-requests/mine?cursor=${encodeURIComponent(mine.nextCursor)}`,
      "GET",
      undefined,
      otherCustomerCookie,
    ),
    400,
  );

  const actual = [...first.bookingRequests, ...second.bookingRequests].map(
    (row: any) => row.id,
  );

  assert.equal(new Set(actual).size, 53);
  assert.deepEqual(actual, expected);
  const removedId = first.bookingRequests.at(-1).id;
  await pool.query("DELETE FROM event_days WHERE booking_request_id = $1", [
    removedId,
  ]);
  await pool.query("DELETE FROM booking_requests WHERE id = $1", [removedId]);
  const afterDeletion = await read(
    await call(
      `${base}&cursor=${first.nextCursor}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(
    afterDeletion.bookingRequests.map((row: any) => row.id),
    second.bookingRequests.map((row: any) => row.id),
  );
  const calendar = await read(
    await call(
      "/admin/booking-requests/calendar?month=2097-05&status=under_review",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(calendar.dailyCounts, [
    { preferredDate: "2097-05-11", count: 52 },
    { preferredDate: "2097-05-12", count: 52 },
  ]);
  const unrequested = await read(
    await call(
      "/admin/booking-requests?preferredDate=2097-05-10",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(unrequested.bookingRequests.length, 0);
});

async function createDatesBooking(
  dates = ["2099-12-05", "2099-12-07", "2099-12-08"],
  timeZone = "Asia/Manila",
) {
  const pkg = await db
    .insertInto("packages")
    .values({
      slug: `dates-${randomUUID()}`,
      name: `Dates fixture ${randomUUID()}`,
      max_guests: 100,
      price: 1000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  return (
    await read(
      await call(
        "/booking-requests",
        "POST",
        {
          packageId: pkg.id,
          eventType: "Wedding",
          requestedDays: dates.map((date) => ({ date })),
          timeZone,
          contactName: "Customer",
          phoneNumber: "09123456789",
        },
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
}

test("status history is bounded, ordered, scoped, and authorized", async () => {
  const booking = await createDatesBooking(["2099-12-05"]);
  const other = await createDatesBooking(["2099-12-06"]);
  await pool.query(
    `INSERT INTO booking_request_status_history (booking_request_id, status, changed_by, reason, created_at)
    SELECT $1, 'needs_details', $2, 'History ' || n, '2050-01-01T00:00:00Z'::timestamptz + (n / 2) * interval '1 microsecond' FROM generate_series(1, 52) n`,
    [booking.id, customerId],
  );

  const expected = (
    await pool.query(
      "SELECT id FROM booking_request_status_history WHERE booking_request_id=$1 ORDER BY created_at, id",
      [booking.id],
    )
  ).rows.map((row) => row.id);

  const path = `/booking-requests/${booking.id}/status-history`;

  const adminPath = (id: string) =>
    `/admin/booking-requests/${id}/status-history`;

  await read(await call(path), 401);
  await read(await call(path, "GET", undefined, otherCustomerCookie), 404);
  await read(
    await call(
      `${adminPath(booking.id)}?order=newest`,
      "GET",
      undefined,
      customerCookie,
    ),
    403,
  );
  await read(
    await call(
      `/booking-requests/${randomUUID()}/status-history`,
      "GET",
      undefined,
      customerCookie,
    ),
    404,
  );
  await read(
    await call(`${path}?limit=51`, "GET", undefined, customerCookie),
    400,
  );
  await read(
    await call(`${path}?cursor=invalid`, "GET", undefined, customerCookie),
    400,
  );
  const firstResponse = await call(path, "GET", undefined, customerCookie);
  assert.equal(firstResponse.headers.get("cache-control"), "private, no-store");
  const first = await read(firstResponse, 200);
  assert.equal(first.history.length, 15);
  assert.ok(first.nextCursor);
  const customerWithOrder = await read(
    await call(`${path}?order=newest`, "GET", undefined, customerCookie),
    200,
  );
  assert.deepEqual(customerWithOrder, first);
  const forged = JSON.parse(
    Buffer.from(first.nextCursor, "base64url").toString("utf8"),
  );
  forged.position.createdAt = "0000-01-01T00:00:00.000001Z";
  const forgedCursor = Buffer.from(JSON.stringify(forged)).toString(
    "base64url",
  );
  await read(
    await call(
      `${path}?cursor=${forgedCursor}`,
      "GET",
      undefined,
      customerCookie,
    ),
    400,
  );
  const second = await read(
    await call(
      `${path}?limit=50&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(second.nextCursor, null);
  assert.deepEqual(
    [...first.history, ...second.history].map(
      (item: { id: string }) => item.id,
    ),
    expected,
  );
  const adminHistory = await read(
    await call(
      `${adminPath(booking.id)}?limit=50`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(
    adminHistory.history.map((item: { id: string }) => item.id),
    expected.slice(0, 50),
  );
  await read(
    await call(
      `${adminPath(booking.id)}?order=invalid`,
      "GET",
      undefined,
      adminCookie,
    ),
    400,
  );
  const newestFirst = await read(
    await call(
      `${adminPath(booking.id)}?order=newest&limit=4`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(newestFirst.history.length, 4);
  assert.ok(newestFirst.nextCursor);
  const newestCursor = encodeURIComponent(newestFirst.nextCursor);
  const newestRest = await read(
    await call(
      `${adminPath(booking.id)}?order=newest&limit=50&cursor=${newestCursor}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(newestRest.nextCursor, null);
  assert.deepEqual(
    [...newestFirst.history, ...newestRest.history].map(
      (item: { id: string }) => item.id,
    ),
    [...expected].reverse(),
  );

  for (const wrongScopePath of [
    `${adminPath(booking.id)}?cursor=${newestCursor}`,
    `${adminPath(other.id)}?order=newest&cursor=${newestCursor}`,
    `${adminPath(booking.id)}?order=newest&cursor=${encodeURIComponent(adminHistory.nextCursor)}`,
  ]) {
    await read(await call(wrongScopePath, "GET", undefined, adminCookie), 400);
  }

  await read(
    await call(
      `/booking-requests/${other.id}/status-history?cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      customerCookie,
    ),
    400,
  );
  await read(
    await call(
      `${adminPath(booking.id)}?cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    400,
  );
  await pool.query("DELETE FROM booking_request_status_history WHERE id=$1", [
    first.history.at(-1).id,
  ]);
  const afterDelete = await read(
    await call(
      `${path}?limit=50&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.deepEqual(
    afterDelete.history.map((item: { id: string }) => item.id),
    second.history.map((item: { id: string }) => item.id),
  );
  await pool.query(
    "DELETE FROM event_days WHERE booking_request_id = ANY($1::uuid[])",
    [[booking.id, other.id]],
  );
  await pool.query("DELETE FROM booking_requests WHERE id = ANY($1::uuid[])", [
    [booking.id, other.id],
  ]);
});

const timesPath = (id: string, date: string) =>
  `/booking-requests/${id}/requested-days/${date}/times`;

const sampleTimes = {
  startsAt: "2099-12-05T23:00:00+08:00",
  endsAt: "2099-12-06T02:00:00+08:00",
};

test("nonconsecutive dates create atomically in order, appear on every calendar day and preserve conversation policy", async () => {
  const booking = await createDatesBooking([
    "2099-12-08",
    "2099-12-05",
    "2099-12-07",
  ]);
  assert.deepEqual(
    booking.requestedDays.map((day: { date: string }) => day.date),
    ["2099-12-05", "2099-12-07", "2099-12-08"],
  );
  assert.equal(booking.durationHours, null);
  assert.equal(booking.requestedDayCount, 3);
  assert.equal(booking.durationMode, "multi_day");
  assert.equal(
    (
      await read(
        await call(
          `/booking-requests/${booking.id}/status-history`,
          "GET",
          undefined,
          customerCookie,
        ),
        200,
      )
    ).history.length,
    1,
  );
  const conversation = await pool.query(
    "SELECT id FROM conversations WHERE booking_request_id=$1",
    [booking.id],
  );
  assert.equal(conversation.rowCount, 1);
  const calendar = await read(
    await call(
      "/admin/booking-requests/calendar?month=2099-12&status=under_review",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );

  for (const date of ["2099-12-05", "2099-12-07", "2099-12-08"]) {
    assert.ok(
      calendar.dailyCounts.some(
        (day: { preferredDate: string; count: number }) =>
          day.preferredDate === date && day.count >= 1,
      ),
    );
    const page = await read(
      await call(
        `/admin/booking-requests?preferredDate=${date}&status=under_review&limit=1`,
        "GET",
        undefined,
        adminCookie,
      ),
      200,
    );
    assert.equal(page.bookingRequests[0].id, booking.id);
  }

  const absent = await read(
    await call(
      "/admin/booking-requests?preferredDate=2099-12-06",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.ok(
    !absent.bookingRequests.some((r: { id: string }) => r.id === booking.id),
  );
  const saved = (
    await read(
      await call(
        timesPath(booking.id, "2099-12-05"),
        "PATCH",
        { ...sampleTimes, expectedUpdatedAt: booking.updatedAt },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(saved.durationHours, null);
  assert.deepEqual(
    (
      await pool.query(
        "SELECT day::text, starts_at, ends_at, status FROM event_days WHERE booking_request_id=$1 ORDER BY day",
        [booking.id],
      )
    ).rows,
    [
      {
        day: "2099-12-05",
        starts_at: new Date(sampleTimes.startsAt),
        ends_at: new Date(sampleTimes.endsAt),
        status: "requested",
      },
      {
        day: "2099-12-07",
        starts_at: null,
        ends_at: null,
        status: "requested",
      },
      {
        day: "2099-12-08",
        starts_at: null,
        ends_at: null,
        status: "requested",
      },
    ],
  );
  await read(
    await call(
      `/admin/booking-requests/${booking.id}/status`,
      "PATCH",
      { status: "accepted" },
      adminCookie,
    ),
    200,
  );
  const filtered = await read(
    await call(
      "/admin/booking-requests/calendar?month=2099-12&status=under_review",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(filtered.dailyCounts, []);
  const accepted = await read(
    await call(
      "/admin/booking-requests/calendar?month=2099-12&status=accepted",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(accepted.dailyCounts, [
    { preferredDate: "2099-12-05", count: 1 },
    { preferredDate: "2099-12-07", count: 1 },
    { preferredDate: "2099-12-08", count: 1 },
  ]);
});

test("owner saves independent per-day times with exact revisions; roles, state and invalid ranges reject without writes", async () => {
  const booking = await createDatesBooking();
  const path = timesPath(booking.id, "2099-12-05"),
    input = { ...sampleTimes, expectedUpdatedAt: booking.updatedAt };
  await read(await call(path, "PATCH", input), 401);
  await read(await call(path, "PATCH", input, superAdminCookie), 403);
  await read(await call(path, "PATCH", input, adminCookie), 404);
  await read(await call(path, "PATCH", input, otherCustomerCookie), 404);

  for (const invalid of [
    { endsAt: undefined },
    { endsAt: sampleTimes.startsAt },
    { startsAt: "2099-12-04T23:00:00+08:00" },
    { endsAt: "2099-12-07T02:00:00+08:00" },
    { eventDayId: randomUUID() },
  ])
    await read(
      await call(path, "PATCH", { ...input, ...invalid }, customerCookie),
      400,
    );

  await read(
    await call(
      timesPath(booking.id, "2099-12-06"),
      "PATCH",
      input,
      customerCookie,
    ),
    404,
  );
  assert.deepEqual(
    (
      await read(
        await call(
          `/booking-requests/${booking.id}`,
          "GET",
          undefined,
          customerCookie,
        ),
        200,
      )
    ).bookingRequest,
    booking,
  );
  // A real database microsecond revision must survive DTO serialization and stale comparison.
  await pool.query(
    "UPDATE booking_requests SET updated_at='2090-01-01T00:00:00.123456Z' WHERE id=$1",
    [booking.id],
  );
  const revision = (
    await read(
      await call(
        `/booking-requests/${booking.id}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest.updatedAt;
  assert.equal(revision, "2090-01-01T00:00:00.123456Z");
  await read(
    await call(
      path,
      "PATCH",
      { ...input, expectedUpdatedAt: "2090-01-01T00:00:00.123Z" },
      customerCookie,
    ),
    409,
  );
  const saved = (
    await read(
      await call(
        path,
        "PATCH",
        { ...input, expectedUpdatedAt: revision },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.notEqual(saved.updatedAt, revision);
  assert.deepEqual(saved.requestedDays[0], {
    date: "2099-12-05",
    startsAt: "2099-12-05T15:00:00.000Z",
    endsAt: "2099-12-05T18:00:00.000Z",
    id: saved.eventDays[0].id,
  });
  assert.equal(saved.requestedDays[1].startsAt, null);
  await read(
    await call(
      path,
      "PATCH",
      { ...input, expectedUpdatedAt: revision },
      customerCookie,
    ),
    409,
  );
  const second = (
    await read(
      await call(
        timesPath(booking.id, "2099-12-07"),
        "PATCH",
        {
          startsAt: "2099-12-07T10:00:00+08:00",
          endsAt: "2099-12-07T12:00:00+08:00",
          expectedUpdatedAt: saved.updatedAt,
        },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.deepEqual(second.requestedDays[0], saved.requestedDays[0]);
  assert.equal(second.requestedDays[2].startsAt, null);
  assert.equal(second.durationHours, null);
  const complete = (
    await read(
      await call(
        timesPath(booking.id, "2099-12-08"),
        "PATCH",
        {
          startsAt: "2099-12-08T09:00:00+08:00",
          endsAt: "2099-12-08T10:30:00+08:00",
          expectedUpdatedAt: second.updatedAt,
        },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  // Three hours overnight, two on the 7th, and ninety minutes on the 8th.
  assert.equal(complete.durationHours, 6.5);
  assert.equal(complete.requestedDayCount, 3);
  const needs = (
    await read(
      await call(
        `/admin/booking-requests/${booking.id}/status`,
        "PATCH",
        { status: "needs_details", reason: "Details" },
        adminCookie,
      ),
      200,
    )
  ).bookingRequest;
  await read(
    await call(
      path,
      "PATCH",
      { ...input, expectedUpdatedAt: complete.updatedAt },
      customerCookie,
    ),
    409,
  );
  const editable = (
    await read(
      await call(
        path,
        "PATCH",
        { ...input, expectedUpdatedAt: needs.updatedAt },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(editable.status, "needs_details");
  assert.equal(editable.durationHours, 6.5);

  for (const status of ["declined", "cancelled"]) {
    const terminal = await createDatesBooking();
    const result = (
      await read(
        await call(
          `/admin/booking-requests/${terminal.id}/status`,
          "PATCH",
          { status, reason: "Terminal" },
          adminCookie,
        ),
        200,
      )
    ).bookingRequest;
    await read(
      await call(
        timesPath(terminal.id, "2099-12-05"),
        "PATCH",
        { ...input, expectedUpdatedAt: result.updatedAt },
        customerCookie,
      ),
      409,
    );
  }
});

test("repeated DST local times are rejected while unambiguous offset and overnight times persist", async () => {
  const booking = await createDatesBooking(["2027-11-07"], "America/New_York");
  const path = timesPath(booking.id, "2027-11-07");

  for (const startsAt of [
    "2027-11-07T01:30:00-04:00",
    "2027-11-07T01:30:00-05:00",
  ])
    await read(
      await call(
        path,
        "PATCH",
        {
          startsAt,
          endsAt: "2027-11-07T03:00:00-05:00",
          expectedUpdatedAt: booking.updatedAt,
        },
        customerCookie,
      ),
      400,
    );

  const saved = (
    await read(
      await call(
        path,
        "PATCH",
        {
          startsAt: "2027-11-07T03:00:00-05:00",
          endsAt: "2027-11-08T01:00:00-05:00",
          expectedUpdatedAt: booking.updatedAt,
        },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(saved.requestedDays[0].startsAt, "2027-11-07T08:00:00.000Z");
  assert.equal(saved.durationHours, 22);
});

test("concurrent per-day saves reject one stale writer and retain every other entry", async () => {
  const booking = await createDatesBooking();

  const results = await Promise.all(
    ["2099-12-05", "2099-12-07"].map((date) =>
      call(
        timesPath(booking.id, date),
        "PATCH",
        {
          startsAt: `${date}T10:00:00+08:00`,
          endsAt: `${date}T12:00:00+08:00`,
          expectedUpdatedAt: booking.updatedAt,
        },
        customerCookie,
      ),
    ),
  );

  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const saved = (
    await read(
      await call(
        `/booking-requests/${booking.id}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(
    saved.requestedDays.filter(
      (day: { startsAt: string | null }) => day.startsAt !== null,
    ).length,
    1,
  );
});

test("manual requests preserve unknown and flexible dates without reserving days", async () => {
  for (const preference of [
    {},
    { dateFlexible: true, datePreference: "Any weekend in May for two days" },
  ]) {
    const booking = (
      await read(
        await call(
          "/booking-requests",
          "POST",
          {
            eventType: "Reunion",
            requestedDays: [],
            timeZone: "Asia/Manila",
            contactName: "Customer",
            phoneNumber: "09123456789",
            preferredVenueLocation: "Ground floor",
            guestCount: 22,
            ...preference,
          },
          customerCookie,
        ),
        201,
      )
    ).bookingRequest;
    assert.equal(booking.requestedDays, null);
    assert.equal(booking.durationMode, null);
    assert.equal(booking.requestedDayCount, null);
    assert.equal(booking.durationHours, null);
    assert.equal(booking.exceedsGuestCapacity, false);
    assert.equal(
      booking.inquiryDetails.dateFlexible,
      preference.dateFlexible ?? false,
    );
    assert.equal(
      booking.inquiryDetails.datePreference,
      preference.datePreference ?? null,
    );
    assert.equal(booking.inquiryDetails.venuePreference, "Ground floor");
    assert.deepEqual(booking.eventDays, []);
    assert.deepEqual(
      (
        await read(
          await call(
            `/admin/booking-requests/${booking.id}`,
            "GET",
            undefined,
            adminCookie,
          ),
          200,
        )
      ).bookingRequest,
      booking,
    );
    assert.equal(
      (
        await pool.query(
          "SELECT id FROM event_days WHERE booking_request_id=$1",
          [booking.id],
        )
      ).rowCount,
      0,
    );
  }
});

test("customer directory searches and pages customers while keeping population statistics", async () => {
  const marker = `directory-${randomUUID()}`;
  const created = await pool.query(
    `INSERT INTO users(email,display_name,role,password_hash)
    SELECT $1 || n || '@example.test', 'Directory ' || lpad(n::text, 3, '0'), 'customer', 'unused'
    FROM generate_series(1, 18) n RETURNING id`,
    [marker],
  );
  await pool.query(
    "INSERT INTO users(email,display_name,role,password_hash) VALUES ($1, 'Directory admin', 'admin', 'unused')",
    [`${marker}-admin@example.test`],
  );
  const base = `/admin/users?search=${marker}&limit=7`;
  const first = await read(
    await call(base, "GET", undefined, adminCookie),
    200,
  );
  const second = await read(
    await call(
      `${base}&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  const third = await read(
    await call(
      `${base}&cursor=${encodeURIComponent(second.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  const rows = [...first.customers, ...second.customers, ...third.customers];
  assert.equal(rows.length, 18);
  assert.equal(new Set(rows.map((row: any) => row.id)).size, 18);
  assert.deepEqual(
    rows.map((row: any) => row.displayName),
    [...rows.map((row: any) => row.displayName)].sort(),
  );
  assert.ok(
    rows.every((row: any) => row.role === "customer" && !("staffRole" in row)),
  );
  assert.equal("staff" in first, false);
  assert.deepEqual(Object.keys(first.stats).sort(), [
    "customerJoined",
    "customerTotal",
  ]);
  assert.ok(first.stats.customerTotal >= created.rows.length);
  assert.deepEqual(first.stats, second.stats);
  assert.equal(third.nextCursor, null);
  await read(
    await call(
      `/admin/users?search=other&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    400,
  );
  await read(await call(base, "GET", undefined, customerCookie), 403);
});

test("general conversation can become one package-less request atomically", async () => {
  const input = {
    eventType: "Wedding",
    requestedDays: [{ date: "2099-04-01" }],
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
  };
  const thread = await db
    .insertInto("conversations")
    .values({
      organizer_id: testOrganizerId,
      customer_id: customerId,
      ai_enabled: false,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await db
    .insertInto("messages")
    .values({
      conversation_id: thread.id,
      sender_id: customerId,
      sender_role: "customer",
      body: "Preserve this",
    })
    .execute();
  assert.equal(
    (
      await call(
        "/booking-requests",
        "POST",
        { ...input, conversationId: thread.id },
        otherCustomerCookie,
      )
    ).status,
    409,
  );

  const attempts = await Promise.all(
    [1, 2].map(() =>
      call(
        "/booking-requests",
        "POST",
        { ...input, conversationId: thread.id },
        customerCookie,
      ),
    ),
  );

  assert.deepEqual(attempts.map((x) => x.status).sort(), [201, 409]);

  const created = (
    await read(
      attempts.find((x) => x.status === 201)!,
      201,
    )
  ).bookingRequest;

  assert.equal(created.packageId, null);
  assert.equal(created.packageName, null);
  assert.equal(created.packagePrice, null);
  assert.equal(created.packageMaxGuests, null);
  const linked = await db
    .selectFrom("conversations")
    .selectAll()
    .where("id", "=", thread.id)
    .executeTakeFirstOrThrow();
  assert.equal(linked.booking_request_id, created.id);
  assert.equal(linked.ai_enabled, false);
  assert.equal(
    (
      await db
        .selectFrom("messages")
        .selectAll()
        .where("conversation_id", "=", thread.id)
        .execute()
    ).length,
    1,
  );
  assert.equal(
    (
      await db
        .selectFrom("conversations")
        .selectAll()
        .where("booking_request_id", "=", created.id)
        .execute()
    ).length,
    1,
  );
  assert.equal(
    (
      await call(
        `/booking-requests/${created.id}/package`,
        "GET",
        undefined,
        otherCustomerCookie,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await read(
        await call(
          `/booking-requests/${created.id}/package`,
          "GET",
          undefined,
          customerCookie,
        ),
        200,
      )
    ).package,
    null,
  );
  const unbound = await db
    .insertInto("conversations")
    .values({ organizer_id: testOrganizerId, customer_id: customerId })
    .returning("id")
    .executeTakeFirstOrThrow();

  const intakeCounts = async () =>
    (
      await pool.query(`SELECT
      (SELECT count(*) FROM booking_requests) AS requests,
      (SELECT count(*) FROM event_days) AS days,
      (SELECT count(*) FROM event_services) AS services,
      (SELECT count(*) FROM booking_request_status_history) AS history`)
    ).rows[0];

  const countsBefore = await intakeCounts();
  assert.equal(
    (
      await call(
        "/booking-requests",
        "POST",
        { ...input, packageId: randomUUID(), conversationId: unbound.id },
        customerCookie,
      )
    ).status,
    409,
  );
  assert.deepEqual(await intakeCounts(), countsBefore);
  assert.equal(
    (
      await db
        .selectFrom("conversations")
        .select("booking_request_id")
        .where("id", "=", unbound.id)
        .executeTakeFirstOrThrow()
    ).booking_request_id,
    null,
  );
  const guest = await db
    .insertInto("guest_chat_identities")
    .values({ token_hash: randomUUID() })
    .returning("id")
    .executeTakeFirstOrThrow();
  const guestThread = await db
    .insertInto("conversations")
    .values({
      organizer_id: testOrganizerId,
      guest_identity_id: guest.id,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  assert.equal(
    (
      await call(
        "/booking-requests",
        "POST",
        { ...input, conversationId: guestThread.id },
        customerCookie,
      )
    ).status,
    409,
  );
  const rollbackService = await db
    .insertInto("services")
    .values({
      name: "Rehearsal host",
      slug: "rollback-rehearsal-host",
      description: "Rehearsal coverage",
      hourly_rate_pesos: 400,
    })
    .returning(["id", "updated_at"])
    .executeTakeFirstOrThrow();
  await pool.query(
    "CREATE FUNCTION reject_booking_link_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.booking_request_id IS NOT NULL THEN RAISE EXCEPTION 'test link failure'; END IF; RETURN NEW; END $$",
  );
  await pool.query(
    "CREATE TRIGGER reject_booking_link_test BEFORE UPDATE OF booking_request_id ON conversations FOR EACH ROW EXECUTE FUNCTION reject_booking_link_test()",
  );

  try {
    assert.equal(
      (
        await call(
          "/booking-requests",
          "POST",
          {
            ...input,
            conversationId: unbound.id,
            requestedAddons: [
              {
                serviceId: rollbackService.id,
                serviceUpdatedAt: rollbackService.updated_at.toISOString(),
                hours: 2,
              },
            ],
          },
          customerCookie,
        )
      ).status,
      500,
    );
    assert.deepEqual(await intakeCounts(), countsBefore);
    assert.equal(
      (
        await db
          .selectFrom("conversations")
          .select("booking_request_id")
          .where("id", "=", unbound.id)
          .executeTakeFirstOrThrow()
      ).booking_request_id,
      null,
    );
  } finally {
    await pool.query("DROP TRIGGER reject_booking_link_test ON conversations");
    await pool.query("DROP FUNCTION reject_booking_link_test()");
  }

  const plain = (
    await read(
      await call("/booking-requests", "POST", input, customerCookie),
      201,
    )
  ).bookingRequest;
  assert.equal(plain.packageId, null);
  const calendarPath = `/admin/event-days?bookingRequestId=${plain.id}`;
  assert.deepEqual(
    (await read(await call(calendarPath, "GET", undefined, adminCookie), 200))
      .eventDays,
    [],
  );
  await read(
    await call(
      timesPath(plain.id, "2099-04-01"),
      "PATCH",
      {
        expectedUpdatedAt: plain.updatedAt,
        startsAt: "2099-04-01T01:00:00Z",
        endsAt: "2099-04-01T02:00:00Z",
      },
      customerCookie,
    ),
    200,
  );
  const accepted = (
    await read(
      await call(
        `/admin/booking-requests/${plain.id}/status`,
        "PATCH",
        { status: "accepted" },
        adminCookie,
      ),
      200,
    )
  ).bookingRequest;
  const retired = await call(
    "/admin/event-days/schedule-requested-days",
    "POST",
    { bookingRequestId: plain.id, expectedUpdatedAt: accepted.updatedAt },
    adminCookie,
  );
  assert.equal(retired.status, 404);
  const schedule = await read(
    await call(calendarPath, "GET", undefined, adminCookie),
    200,
  );
  assert.deepEqual(schedule.eventDays, []);
  assert.equal(accepted.requestedDayCount, 1);
  assert.equal(accepted.durationHours, 1);
  assert.equal(accepted.eventDays[0].status, "requested");
  const pkg = await db
    .insertInto("packages")
    .values({
      name: "Attachment",
      slug: `attachment-${randomUUID()}`,
      max_guests: 10,
      price: 1000,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const attach = {
    packageId: pkg.id,
    expectedBookingUpdatedAt: created.updatedAt,
    packageUpdatedAt: pkg.updated_at.toISOString(),
  };
  assert.equal(
    (
      await call(
        `/admin/booking-requests/${created.id}/package`,
        "POST",
        attach,
        customerCookie,
      )
    ).status,
    403,
  );
  const updated = (
    await read(
      await call(
        `/admin/booking-requests/${created.id}/package`,
        "POST",
        attach,
        adminCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(updated.packageId, pkg.id);
  const audit = await db
    .selectFrom("audit_events")
    .selectAll()
    .where("entity_id", "=", created.id)
    .where("action", "=", "booking.catalog_package_attached")
    .execute();
  assert.equal(audit.length, 1);

  assert.equal(
    (
      await call(
        `/admin/booking-requests/${created.id}/package`,
        "POST",
        { ...attach, expectedBookingUpdatedAt: updated.updatedAt },
        adminCookie,
      )
    ).status,
    409,
  );
});

test("manual add-ons validate current catalog terms and persist an atomic snapshot", async () => {
  const fixed = await db
    .insertInto("services")
    .values({
      slug: "manual-addon-fixed",
      name: "Manual fixed",
      description: "Fixture",
      hourly_rate_pesos: 200,
      fixed_price_pesos: 1000,
      included_hours: 3,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const hourly = await db
    .insertInto("services")
    .values({
      slug: "manual-addon-hourly",
      name: "Manual hourly",
      description: "Fixture",
      hourly_rate_pesos: 300,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const legacy = await db
    .insertInto("services")
    .values({
      slug: "manual-addon-legacy",
      name: "Manual legacy",
      description: "Fixture",
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const pkg = await db
    .insertInto("packages")
    .values({
      slug: "manual-addon-package",
      name: "Manual package",
      max_guests: 20,
      price: 1000,
      canvas: JSON.stringify([
        {
          id: randomUUID(),
          title: "Included",
          widgets: [
            {
              id: randomUUID(),
              type: "service",
              x: 0,
              y: 0,
              w: 6,
              h: 4,
              markdown: "",
              mediaId: null,
              alt: "",
              caption: "",
              autoplay: false,
              serviceId: fixed.id,
            },
          ],
        },
      ]),
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const base = {
    eventType: "Wedding",
    requestedDays: [{ date: "2099-04-01" }],
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
  };

  const selection = (service: typeof fixed, hours: number) => ({
    serviceId: service.id,
    serviceUpdatedAt: service.updated_at.toISOString(),
    hours,
  });

  const post = (body: unknown) =>
    call("/booking-requests", "POST", body, customerCookie);

  const beforeCount = Number(
    (await pool.query("SELECT count(*) AS n FROM booking_requests")).rows[0].n,
  );

  for (const [addons, status, extra] of [
    [[selection(fixed, -1)], 400, {}],
    [
      [
        selection(fixed, 0),
        { ...selection(fixed, 1), serviceId: fixed.id.toUpperCase() },
      ],
      400,
      {},
    ],
    [[selection(hourly, 0)], 400, {}],
    [[selection(legacy, 1)], 409, {}],
    [
      [
        {
          ...selection(fixed, 0),
          serviceUpdatedAt: "2000-01-01T00:00:00.000Z",
        },
      ],
      409,
      {},
    ],
    [[{ ...selection(fixed, 0), serviceId: randomUUID() }], 409, {}],
    [
      [selection(fixed, 0)],
      409,
      { packageId: pkg.id, packageUpdatedAt: pkg.updated_at.toISOString() },
    ],
  ] as const) {
    const result = await read(
      await post({ ...base, ...extra, requestedAddons: addons }),
      status,
    );

    if (status === 409) {
      assert.equal(result.code, "requested_addon_conflict");
      assert.equal(result.resourceId, addons[0].serviceId);
    }
  }

  assert.equal(
    Number(
      (await pool.query("SELECT count(*) AS n FROM booking_requests")).rows[0]
        .n,
    ),
    beforeCount,
  );
  const archived = await db
    .updateTable("services")
    .set({ archived_at: new Date() })
    .where("id", "=", legacy.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await read(
    await post({ ...base, requestedAddons: [selection(archived, 1)] }),
    409,
  );

  const created = (
    await read(
      await post({
        ...base,
        requestedAddons: [selection(fixed, 0), selection(hourly, 2)],
      }),
      201,
    )
  ).bookingRequest;
  const selections: ReviewedBookingService[] = created.requestedServices;
  const fixedSelection = serviceById(selections, fixed.id);
  const hourlySelection = serviceById(selections, hourly.id);

  assert.equal(selections.length, 2);
  assert.equal(fixedSelection.hours, 3);
  assert.equal(hourlySelection.hours, 2);
  assert.deepEqual(fixedSelection.catalogPricing, {
    fixedPricePesos: 1000,
    includedHours: 3,
    hourlyRatePesos: 200,
  });
  assert.deepEqual(hourlySelection.catalogPricing, {
    fixedPricePesos: null,
    includedHours: null,
    hourlyRatePesos: 300,
  });
  assert.equal(fixedSelection.included, false);
  assert.equal(fixedSelection.notes, null);

  const moreServices = await db
    .insertInto("services")
    .values(
      Array.from({ length: 50 }, (_, index) => ({
        slug: `manual-addon-body-${index}`,
        name: `Manual add-on ${index + 1}`,
        description: "Fixture",
        hourly_rate_pesos: 200,
      })),
    )
    .returningAll()
    .execute();

  const largeRequest = {
    ...base,
    specialRequests: "あ".repeat(4000),
    requestedAddons: moreServices.map((service) => selection(service, 1)),
  };

  assert.ok(Buffer.byteLength(JSON.stringify(largeRequest)) > 16 * 1024);
  const largeBooking = (await read(await post(largeRequest), 201))
    .bookingRequest;
  assert.equal(largeBooking.requestedServices.length, moreServices.length);
  const second = (
    await read(
      await post({ ...base, requestedAddons: [selection(fixed, 2)] }),
      201,
    )
  ).bookingRequest;
  assert.equal(second.requestedServices[0].hours, 5);
  const stored = await db
    .selectFrom("event_services")
    .selectAll()
    .where("booking_request_id", "=", created.id)
    .execute();
  assert.equal(stored.length, 2);
  assert.equal("services" in created.inquiryDetails, false);

  for (const item of created.requestedServices) {
    const row = stored.find((entry) => entry.id === item.id);

    assert.ok(row);
    assert.equal(row.service_id, item.serviceId);
    assert.equal(row.service_name, item.name);
    assert.equal(row.organizer_id, created.organizerId);
    assert.equal(row.added_by, "customer");
    assert.equal(Number(row.requested_hours), item.hours);
    assert.equal(row.notes, null);
    assert.deepEqual(row.pricing, item.catalogPricing);
    assert.deepEqual(row.offer, {
      ...item.catalogPricing,
      totalHours: item.hours,
    });
    assert.equal(Date.parse(item.updatedAt), row.updated_at.getTime());
  }

  await db
    .updateTable("services")
    .set({ hourly_rate_pesos: 999, name: "Repriced service" })
    .where("id", "=", hourly.id)
    .execute();
  const adminView = (
    await read(
      await call(
        `/admin/booking-requests/${created.id}`,
        "GET",
        undefined,
        adminCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.deepEqual(adminView.requestedServices, created.requestedServices);
  const customerView = (
    await read(
      await call(
        `/booking-requests/${created.id}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.deepEqual(customerView.requestedServices, created.requestedServices);
});

test("conversational intake preserves partial corrections, distinguishes package inclusions and rechecks public catalog rows", async () => {
  const { applyBookingDraftPatch, bookingDraftPatchSchema } =
    await import("@event-management/contracts/booking-draft");
  const { resolveBookingDraft } =
    await import("../src/services/booking-requests/resolve-booking-draft.js");
  const service = await db
    .insertInto("services")
    .values({
      slug: "draft-included",
      name: "Draft fixture service",
      description: "Fixture",
      hourly_rate_pesos: 100,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const pkg = await db
    .insertInto("packages")
    .values({
      slug: "draft-selection",
      name: "Draft fixture package",
      max_guests: 10,
      price: 2345,
      canvas: JSON.stringify([
        {
          id: randomUUID(),
          title: "Included services",
          widgets: [
            {
              id: randomUUID(),
              type: "service",
              x: 0,
              y: 0,
              w: 6,
              h: 4,
              markdown: "",
              mediaId: null,
              alt: "",
              caption: "",
              autoplay: false,
              serviceId: service.id,
            },
          ],
        },
      ]),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const initial = applyBookingDraftPatch(
    {},
    {
      eventType: "Birthday",
      dateIntent: "multi_day",
      requestedDates: ["2099-09-06", "2099-09-04"],
      packageId: pkg.id,
      upsertServices: [
        { serviceId: service.id, hours: 3, notes: "Set up early" },
        { customName: "Bilingual host" },
      ],
      budget: "PHP 5000 including extras",
      specialRequests: "Evening, accessible entrance",
    },
  );

  const incomplete = await db
    .transaction()
    .execute((trx) => resolveBookingDraft(trx, initial));

  assert.deepEqual(incomplete.missingFields.sort(), [
    "contactName",
    "phoneNumber",
    "timeZone",
  ]);
  assert.equal(incomplete.createInput, null);
  const fields = applyBookingDraftPatch(initial, {
    timeZone: "Asia/Manila",
    contactName: "Fixture Contact",
    phoneNumber: "00000000000",
    guestCount: 20,
    preferredVenueLocation: "Venue undecided",
    upsertServices: [{ serviceId: service.id, hours: 4, notes: null }],
  });

  const result = await db
    .transaction()
    .execute((trx) => resolveBookingDraft(trx, fields, true));

  assert.deepEqual(result.missingFields, []);
  assert.deepEqual(result.createInput?.requestedDays, [
    { date: "2099-09-04" },
    { date: "2099-09-06" },
  ]);
  assert.equal(result.selectedPackage?.price, 2345);
  assert.equal(result.requestedServices.length, 2);
  assert.deepEqual(
    result.requestedServices.map((s) => [s.name, s.included, s.hours, s.notes]),
    [
      ["Draft fixture service", true, 4, null],
      ["Bilingual host", false, null, null],
    ],
  );
  assert.match(result.warnings.join(" "), /capacity/);
  await db
    .updateTable("packages")
    .set({ archived_at: new Date() })
    .where("id", "=", pkg.id)
    .execute();
  await db
    .updateTable("services")
    .set({ archived_at: new Date() })
    .where("id", "=", service.id)
    .execute();

  const stale = await db
    .transaction()
    .execute((trx) => resolveBookingDraft(trx, fields, true));

  assert.equal(stale.createInput, null);
  assert.deepEqual(stale.missingFields.sort(), [
    "packageId",
    "requestedServices",
  ]);
  const optional = applyBookingDraftPatch(fields, {
    packageId: null,
    removeServices: [service.id, "bilingual host"],
    budget: null,
  });

  const noPackage = await db
    .transaction()
    .execute((trx) => resolveBookingDraft(trx, optional));

  assert.deepEqual(noPackage.missingFields, []);
  assert.equal(noPackage.selectedPackage, null);
  assert.equal(optional.budget, undefined);
  assert.deepEqual(noPackage.requestedServices, []);
  const noDates = applyBookingDraftPatch(optional, {
    dateIntent: null,
    requestedDates: null,
  });

  const undecided = await db
    .transaction()
    .execute((trx) => resolveBookingDraft(trx, noDates));

  assert.deepEqual(undecided.missingFields, []);
  assert.deepEqual(undecided.createInput?.requestedDays, []);
  assert.ok(undecided.createInput);
  assert.equal("durationMode" in undecided.createInput, false);
  assert.equal("dateIntent" in undecided.createInput, false);

  for (const patch of [
    { durationMode: "one_day" },
    { requestedDates: ["2099-01-01", "2099-01-01"] },
    { requestedDates: ["2099-02-31"] },
    { timeZone: "invalid/zone" },
  ])
    assert.equal(bookingDraftPatchSchema.safeParse(patch).success, false);

  const corrected = applyBookingDraftPatch(optional, {
    requestedDates: ["2099-01-01"],
  });

  const singleDay = await db
    .transaction()
    .execute((trx) => resolveBookingDraft(trx, corrected));

  assert.deepEqual(singleDay.createInput?.requestedDays, [
    { date: "2099-01-01" },
  ]);

  for (const patch of [
    { requestedDates: ["2000-01-01", "2099-01-01"] },
    { dateIntent: "multi_day" as const, requestedDates: ["2099-01-01"] },
  ]) {
    const invalid = await db
      .transaction()
      .execute((trx) =>
        resolveBookingDraft(trx, applyBookingDraftPatch(optional, patch)),
      );

    assert.equal(invalid.createInput, null);
    assert.ok(invalid.missingFields.includes("requestedDates"));
  }

  const {
    rows: [schema],
  } = await pool.query(
    "select to_regclass('public.conversation_booking_drafts') is null as single_table, relrowsecurity from pg_class where oid = 'public.booking_requests'::regclass",
  );
  assert.deepEqual(schema, { single_table: true, relrowsecurity: true });
});

test("a guest can resume a partial multi-day draft and correct dates without losing service notes", async () => {
  const { readBookingDraftData } =
    await import("../src/data/messages/booking-draft-guard.js");
  const { updateBookingDraftData } =
    await import("../src/data/messages/booking-draft-update.js");
  const { startToolCallData } =
    await import("../src/data/ai/start-tool-call.js");
  const guest = await db
    .insertInto("guest_chat_identities")
    .values({ token_hash: randomUUID() })
    .returning("id")
    .executeTakeFirstOrThrow();
  const thread = await db
    .insertInto("conversations")
    .values({ organizer_id: testOrganizerId, guest_identity_id: guest.id })
    .returning(["id", "ai_version"])
    .executeTakeFirstOrThrow();

  async function edit(
    body: string,
    patch: BookingDraftPatch,
    expectedRevision: string | null,
  ) {
    const message = await db
      .insertInto("messages")
      .values({
        conversation_id: thread.id,
        sender_role: "customer",
        guest_origin: true,
        body,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const tool = await startToolCallData(db, {
      turnId: randomUUID(),
      toolCallId: randomUUID(),
      toolName: "updateBookingDraft",
      customerMessageId: message.id,
      input: patch,
    });
    const result = await updateBookingDraftData({
      db,
      callId: tool.id,
      patch,
      scope: {
        conversationId: thread.id,
        customerId: null,
        guestIdentityId: guest.id,
        customerMessageId: message.id,
        aiVersion: thread.ai_version,
        expectedRevision,
      },
    });
    assert.equal(result.status, "updated");
    const saved = await readBookingDraftData(db, thread.id);
    assert.ok(saved);

    return saved;
  }

  const service = {
    customName: "Acoustic duo",
    hours: 2,
    notes: "After dinner",
  };
  const first = await edit(
    "Two days, with music after dinner",
    {
      eventType: "Anniversary",
      dateIntent: "multi_day",
      specialRequests: "Step-free access",
      upsertServices: [service],
    },
    null,
  );
  assert.equal(first.fields.dateIntent, "multi_day");
  assert.deepEqual(first.fields.requestedServices, [service]);
  assert.equal(
    (
      await pool.query(
        "SELECT id FROM event_days WHERE booking_request_id=$1",
        [first.id],
      )
    ).rowCount,
    0,
  );
  const dates = await edit(
    "July 11 and 13",
    {
      requestedDates: ["2099-07-13", "2099-07-11"],
      timeZone: "Asia/Manila",
    },
    first.revision,
  );
  const corrected = await edit(
    "Change July 13 to July 14",
    {
      requestedDates: ["2099-07-11", "2099-07-14"],
    },
    dates.revision,
  );
  assert.equal(corrected.id, first.id);
  assert.deepEqual(corrected.fields.requestedDates, [
    "2099-07-11",
    "2099-07-14",
  ]);
  assert.deepEqual(corrected.fields.requestedServices, [service]);
  assert.equal(corrected.fields.specialRequests, "Step-free access");
  assert.deepEqual(
    (
      await pool.query(
        "SELECT day::text, status FROM event_days WHERE booking_request_id=$1 ORDER BY day",
        [first.id],
      )
    ).rows,
    [
      { day: "2099-07-11", status: "requested" },
      { day: "2099-07-14", status: "requested" },
    ],
  );
  assert.deepEqual(
    (
      await pool.query(
        `SELECT b.submitted_at, b.customer_id, s.service_id, s.service_name, s.notes
     FROM booking_requests b JOIN event_services s ON s.booking_request_id=b.id
     WHERE b.id=$1`,
        [first.id],
      )
    ).rows,
    [
      {
        submitted_at: null,
        customer_id: null,
        service_id: null,
        service_name: service.customName,
        notes: service.notes,
      },
    ],
  );
});

test("an unsubmitted request stays out of booking detail, management and calendar views", async () => {
  const draft = await db
    .insertInto("booking_requests")
    .values({
      reference: "BR-HIDDEN-DRAFT",
      customer_id: customerId,
      inquiry_details: JSON.stringify({ contact: { name: "Unfinished" } }),
      submitted_at: null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("event_days")
    .values({
      booking_request_id: draft.id,
      day: "2096-03-06",
      status: "requested",
    })
    .execute();
  const chat = await db
    .insertInto("conversations")
    .values({
      organizer_id: testOrganizerId,
      customer_id: customerId,
      booking_request_id: draft.id,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const { findConversationData } =
    await import("../src/data/messages/find-conversation.js");
  const displayed = await findConversationData(db, chat.id);
  assert.equal(displayed?.booking_request_id, null);
  assert.equal(displayed?.booking_request_reference, null);
  const { ensureConversationData } =
    await import("../src/data/messages/ensure-conversation.js");
  const general = await ensureConversationData(db, customerId);
  assert.notEqual(general.id, chat.id);
  assert.equal(general.organizer_id, null);
  await read(
    await call(
      `/booking-requests/${draft.id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    404,
  );
  await read(
    await call(
      `/admin/booking-requests/${draft.id}`,
      "GET",
      undefined,
      adminCookie,
    ),
    404,
  );
  await read(
    await call(
      `/admin/booking-requests/${draft.id}/status`,
      "PATCH",
      { status: "accepted" },
      adminCookie,
    ),
    404,
  );
  const list = await read(
    await call(
      "/admin/booking-requests?preferredDate=2096-03-06",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(list.bookingRequests, []);
  const counts = await read(
    await call(
      "/admin/booking-requests/calendar?month=2096-03",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(counts.dailyCounts, []);
});

test("manual submission retains separate daily attendance and retries once", async () => {
  const input = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    contactName: "Daily Customer",
    phoneNumber: "+639171234567",
    timeZone: "Asia/Manila",
    requestedDays: [
      { date: "2099-09-02", guestCount: 80 },
      { date: "2099-09-01", guestCount: 30 },
    ],
  };
  const first = await read(
    await call("/booking-requests", "POST", input, customerCookie),
    201,
  );
  const retry = await read(
    await call("/booking-requests", "POST", input, customerCookie),
    201,
  );
  assert.equal(retry.bookingRequest.id, first.bookingRequest.id);
  const evidence = await pool.query(
    `select a.action, a.organizer_id = b.organizer_id as organizer_matches,
      a.actor_id = b.customer_id as customer_matches,
      a.created_at = b.submitted_at as timestamp_matches
     from audit_events a join booking_requests b on b.id = a.entity_id
     where a.entity_type = 'booking_request' and b.id = $1
       and a.action like 'booking_request.submitted_%'`,
    [first.bookingRequest.id],
  );
  assert.deepEqual(evidence.rows, [
    {
      action: "booking_request.submitted_manual",
      organizer_matches: true,
      customer_matches: true,
      timestamp_matches: true,
    },
  ]);
  assert.equal(
    (
      await call(
        `/organizers/${testOrganizerId}/inquiries`,
        "POST",
        input,
        customerCookie,
      )
    ).status,
    409,
  );
  const result = await read(
    await call(
      `/booking-requests/${first.bookingRequest.id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.deepEqual(
    result.bookingRequest.eventDays.map(
      ({ date, guestCount }: { date: string; guestCount: number }) => ({
        date,
        guestCount,
      }),
    ),
    [
      { date: "2099-09-01", guestCount: 30 },
      { date: "2099-09-02", guestCount: 80 },
    ],
  );
  const saved = await pool.query(
    "select event_date::text as date, guest_count from event_days where booking_request_id=$1 order by event_date",
    [first.bookingRequest.id],
  );
  assert.deepEqual(saved.rows, [
    { date: "2099-09-01", guest_count: 30 },
    { date: "2099-09-02", guest_count: 80 },
  ]);
  assert.equal(
    (
      await call(
        `/booking-requests/${first.bookingRequest.id}`,
        "GET",
        undefined,
        otherCustomerCookie,
      )
    ).status,
    404,
  );
});
