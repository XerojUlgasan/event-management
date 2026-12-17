import { testOrganizerId } from "./helpers/test-organizer.js";
import { serviceById, submittedInquiry } from "./helpers/submitted-inquiry.js";
import {
  prepareLegacyOrganizer,
  grantLegacyAdmin,
} from "./helpers/legacy-admin-fixture.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { CatalogSection } from "@event-management/contracts/catalog";
import type { ReviewedBookingService } from "@event-management/contracts/booking-draft";
import {
  MAX_QUOTATION_AMOUNT_MINOR,
  MAX_QUOTATION_DESCRIPTION_LENGTH,
  MAX_QUOTATION_ITEMS,
  type Quotation,
  type QuotationPreparation,
  type SendQuotationInput,
} from "@event-management/contracts/quotations";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_quote_test_${randomUUID().replaceAll("-", "")}`;

let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let adminPool: Pool;
let pool: Pool;
let adminCookie: string;
let customerCookie: string;
let secondAdminCookie: string;
let otherCookie: string;
let customerId: string;
let adminId: string;
let packageId: string;

before(async () => {
  // Customer chat in this domain suite must not call the live AI provider.
  setTestConfig({ AI_GATEWAY_API_KEY: undefined });
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
  );
  const connection = {
    host: process.env.DB_HOST ?? "localhost",
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  adminPool = new Pool({ ...connection, database: process.env.DB_NAME });
  await adminPool.query(`CREATE DATABASE "${database}"`);
  pool = new Pool({ ...connection, database });
  const root = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(root, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name)))
    await pool.query(
      await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
    );

  await prepareLegacyOrganizer(pool);
  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));
  async function session(role: string) {
    const token = randomUUID();
    const user = await db
      .insertInto("users")
      .values({
        email: `${randomUUID()}@example.test`,
        display_name: role,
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
  const admin = await session("admin");
  adminCookie = admin.cookie;
  adminId = admin.id;
  secondAdminCookie = (await session("admin")).cookie;
  const customer = await session("customer");
  customerCookie = customer.cookie;
  customerId = customer.id;
  otherCookie = (await session("customer")).cookie;
  packageId = (
    await db
      .insertInto("packages")
      .values({
        slug: `quote-${randomUUID()}`,
        name: "Quotation package",
        max_guests: 100,
        price: 1000,
      })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
});
after(async () => {
  await db?.destroy();
  await pool?.end();

  if (adminPool) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${database}"`);
    } finally {
      await adminPool.end();
    }
  }
});

function call(
  path: string,
  method = "GET",
  body?: unknown,
  cookie = adminCookie,
  headers?: Record<string, string>,
) {
  return app.request(`/v1${path}`, {
    method,
    headers: {
      ...headers,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      Cookie: cookie,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function read(response: Response, status: number): Promise<any> {
  assert.equal(response.status, status, await response.clone().text());

  return response.json();
}

async function booking(selectedPackageId: string | null = packageId) {
  const id = randomUUID();
  await db
    .insertInto("booking_requests")
    .values({
      id,
      reference: `Q-${id}`,
      customer_id: customerId,
      package_id: selectedPackageId,
      event_type: "Wedding",
      time_zone: "Asia/Manila",
      inquiry_details: JSON.stringify(
        submittedInquiry({
          package: selectedPackageId
            ? { id: selectedPackageId, name: "Quotation package" }
            : null,
          guestCount: 22,
        }),
      ),
    })
    .execute();
  await db
    .insertInto("event_days")
    .values(
      ["2099-01-01", "2099-01-03"].map((day) => ({
        booking_request_id: id,
        day,
        status: "requested",
      })),
    )
    .execute();
  await db
    .insertInto("conversations")
    .values({
      organizer_id: testOrganizerId,
      booking_request_id: id,
      customer_id: customerId,
    })
    .execute();

  return (
    await read(
      await call(`/booking-requests/${id}`, "GET", undefined, customerCookie),
      200,
    )
  ).bookingRequest;
}

const quotationPath = (bookingId: string) =>
  `/admin/booking-requests/${bookingId}/quotations`;

async function prepare(bookingId: string): Promise<QuotationPreparation> {
  return (await read(await call(`${quotationPath(bookingId)}/prepare`), 200))
    .preparation;
}

function sendInput(
  prepared: QuotationPreparation,
  items: SendQuotationInput["items"] = [],
  revisionReason = prepared.currentOffer ? "Updated proposal" : null,
): SendQuotationInput {
  const {
    expectedBookingUpdatedAt,
    packageId,
    expectedPackageUpdatedAt,
    currentOffer,
  } = prepared;

  return {
    requestId: randomUUID(),
    expectedBookingUpdatedAt,
    packageId,
    expectedPackageUpdatedAt,
    currentOffer,
    revisionReason,
    expectedScopeRevision: prepared.expectedScopeRevision,
    expectedPricingRevision: prepared.expectedPricingRevision,
    items,
  };
}

function sendRequest(bookingId: string, input: unknown, cookie = adminCookie) {
  return call(`${quotationPath(bookingId)}/send`, "POST", input, cookie);
}

async function send(
  bookingId: string,
  input?: SendQuotationInput,
): Promise<Quotation> {
  return (
    await read(
      await sendRequest(
        bookingId,
        input ?? sendInput(await prepare(bookingId)),
      ),
      200,
    )
  ).quotation;
}

const proposalContent = {
  name: "Status matrix proposal",
  description: "Synthetic proposal without media",
  maxGuests: 50,
  price: { kind: "fixed", currency: "PHP", amountMinor: 100000 },
  sections: [],
};

type MatrixOperation = "send" | "scratch" | "copy" | "update" | "attach";

// Every operation gets its own booking and satisfies all non-status prerequisites.
async function matrixFixture(operation: MatrixOperation) {
  const b = await booking(
    ["scratch", "update", "attach"].includes(operation) ? null : packageId,
  );
  const input =
    operation === "send" ? sendInput(await prepare(b.id)) : undefined;
  let custom: any;

  if (operation === "update")
    custom = await read(
      await call(`/admin/booking-requests/${b.id}/custom-package`, "POST", {
        ...proposalContent,
        expectedBookingUpdatedAt: b.updatedAt,
      }),
      200,
    );

  const source =
    operation === "copy"
      ? await read(await call(`/admin/booking-requests/${b.id}/package`), 200)
      : undefined;
  const currentBooking = custom?.bookingRequest ?? b;

  const invoke = () => {
    switch (operation) {
      case "send":
        return sendRequest(b.id, input);
      case "scratch":
      case "copy":
        return call(`/admin/booking-requests/${b.id}/custom-package`, "POST", {
          ...proposalContent,
          expectedBookingUpdatedAt: currentBooking.updatedAt,
          ...(source ? { expectedUpdatedAt: source.package.updatedAt } : {}),
        });
      case "update":
        return call(`/admin/booking-requests/${b.id}/custom-package`, "PATCH", {
          ...proposalContent,
          description: "Updated synthetic proposal",
          expectedBookingUpdatedAt: currentBooking.updatedAt,
          expectedUpdatedAt: custom.package.updatedAt,
        });
      case "attach":
        return call(`/admin/booking-requests/${b.id}/package`, "POST", {
          packageId,
          expectedBookingUpdatedAt: currentBooking.updatedAt,
        });
    }
  };

  return { id: b.id, invoke };
}

// Include booking, proposals, quotations, conversation, messages and all audits;
// no other tests execute concurrently in this suite.
async function matrixSnapshot(id: string) {
  const result = await pool.query(
    `SELECT
      (SELECT row_to_json(b) FROM booking_requests b WHERE b.id = $1) AS booking,
      (SELECT coalesce(json_agg(d ORDER BY d.id), '[]') FROM event_days d WHERE d.booking_request_id = $1) AS days,
      (SELECT coalesce(json_agg(s ORDER BY s.id), '[]') FROM event_services s WHERE s.booking_request_id = $1) AS services,
      (SELECT coalesce(json_agg(p ORDER BY p.id), '[]') FROM packages p WHERE p.custom_for_booking_request_id = $1) AS proposals,
      (SELECT coalesce(json_agg(p ORDER BY p.id), '[]') FROM packages p WHERE p.package_type = 'catalog') AS catalog,
      (SELECT coalesce(json_agg(q ORDER BY q.id), '[]') FROM quotations q WHERE q.booking_request_id = $1) AS quotations,
      (SELECT row_to_json(brief) FROM inquiry_event_briefs brief WHERE brief.booking_request_id = $1) AS brief,
      (SELECT coalesce(json_agg(c ORDER BY c.id), '[]') FROM conversations c WHERE c.booking_request_id = $1) AS conversations,
      (SELECT coalesce(json_agg(m ORDER BY m.id), '[]') FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.booking_request_id = $1) AS messages,
      (SELECT coalesce(json_agg(a ORDER BY a.id), '[]') FROM audit_events a) AS audits`,
    [id],
  );

  return result.rows[0];
}

async function insertConfirmedBrief(bookingId: string) {
  const quotation = await pool.query<{ id: string }>(
    `INSERT INTO quotations (
      booking_request_id, version, currency, base_amount_minor,
      total_amount_minor, items, status, created_by, offered_package_id, sent_at
    ) VALUES ($1, 1, 'PHP', 100, 100, '[]'::jsonb, 'sent', $2, $3, now())
    RETURNING id`,
    [bookingId, adminId, packageId],
  );
  await pool.query(
    `INSERT INTO inquiry_event_briefs (
      booking_request_id, organizer_id, quotation_id, confirmed_by,
      rule_snapshot, evidence, tasks
    )
    SELECT booking.id, booking.organizer_id, $2, $3, '{}'::jsonb,
      'Agreement recorded', '[]'::jsonb
    FROM booking_requests booking
    WHERE booking.id = $1`,
    [bookingId, quotation.rows[0].id, adminId],
  );
}

const matrixOperations: MatrixOperation[] = [
  "send",
  "scratch",
  "copy",
  "update",
  "attach",
];

test("booking status eligibility for every quotation and proposal write", async () => {
  for (const status of [
    "under_review",
    "needs_details",
    "accepted",
    "declined",
    "cancelled",
  ]) {
    for (const operation of matrixOperations) {
      const fixture = await matrixFixture(operation);
      // Set status without changing the revision, so the status guard itself is tested.
      await pool.query(
        "UPDATE booking_requests SET status = $1 WHERE id = $2",
        [status, fixture.id],
      );
      const before = await matrixSnapshot(fixture.id);
      const response = await fixture.invoke();
      const closed = status === "declined" || status === "cancelled";
      assert.equal(
        response.status,
        closed ? 409 : 200,
        `${status} ${operation}: ${await response.clone().text()}`,
      );

      if (closed)
        assert.deepEqual(
          await matrixSnapshot(fixture.id),
          before,
          `${status} ${operation} committed effects`,
        );
      else
        assert.notDeepEqual(
          await matrixSnapshot(fixture.id),
          before,
          `${status} ${operation} did not persist`,
        );
    }
  }
});

test("explicit closure and confirmation block legacy status and proposal writes", async () => {
  for (const state of ["closed", "confirmed"]) {
    const fixture = await matrixFixture("scratch");

    if (state === "closed")
      await pool.query(
        `INSERT INTO inquiry_workflows (booking_request_id, organizer_id, closed_at)
         SELECT id, organizer_id, now() FROM booking_requests WHERE id = $1`,
        [fixture.id],
      );
    else await insertConfirmedBrief(fixture.id);

    const before = await matrixSnapshot(fixture.id);
    await read(
      await call(`/admin/booking-requests/${fixture.id}/status`, "PATCH", {
        status: "declined",
        reason: "Changed plans",
      }),
      409,
    );
    await read(await fixture.invoke(), 409);
    assert.deepEqual(await matrixSnapshot(fixture.id), before);
  }
});

test("booking conversations permit proposal preparation and delivery regardless of activity", async () => {
  const b = await booking(null);
  await db
    .updateTable("conversations")
    .set({ created_at: new Date("2020-01-01T00:00:00Z") })
    .where("booking_request_id", "=", b.id)
    .execute();
  const custom = await read(
    await call(`/admin/booking-requests/${b.id}/custom-package`, "POST", {
      ...proposalContent,
      expectedBookingUpdatedAt: b.updatedAt,
    }),
    200,
  );
  assert.equal(custom.package.packageType, "custom");
  const quotation = await send(b.id);
  assert.equal(quotation.status, "sent");
});

test("quotation and package prerequisites reject independently without effects", async () => {
  async function rejected(
    id: string,
    request: () => Response | Promise<Response>,
    error: string,
  ) {
    const before = await matrixSnapshot(id);
    const result = await read(await request(), 409);
    assert.equal(result.error, error);
    assert.deepEqual(await matrixSnapshot(id), before);
  }

  const archived = await db
    .insertInto("packages")
    .values({
      slug: `archived-${randomUUID()}`,
      name: "Archived synthetic package",
      max_guests: 50,
      price: 1000,
      archived_at: new Date(),
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const attach = await booking(null);
  await rejected(
    attach.id,
    () =>
      call(`/admin/booking-requests/${attach.id}/package`, "POST", {
        packageId: archived.id,
        expectedBookingUpdatedAt: attach.updatedAt,
      }),
    "Package is unavailable or changed",
  );
  const copyArchived = await booking(null);
  await rejected(
    copyArchived.id,
    () =>
      call(
        `/admin/booking-requests/${copyArchived.id}/custom-package`,
        "POST",
        {
          ...proposalContent,
          sourcePackageId: archived.id,
          expectedUpdatedAt: archived.updated_at.toISOString(),
          expectedBookingUpdatedAt: copyArchived.updatedAt,
        },
      ),
    "Archived packages cannot be customized",
  );

  const staleBooking = await booking(null);
  await pool.query(
    "UPDATE booking_requests SET updated_at = updated_at + interval '1 second' WHERE id = $1",
    [staleBooking.id],
  );
  await rejected(
    staleBooking.id,
    () =>
      call(
        `/admin/booking-requests/${staleBooking.id}/custom-package`,
        "POST",
        {
          ...proposalContent,
          expectedBookingUpdatedAt: staleBooking.updatedAt,
        },
      ),
    "Booking or package changed. Refresh and try again",
  );

  const source = await db
    .insertInto("packages")
    .values({
      slug: `source-${randomUUID()}`,
      name: "Synthetic source package",
      max_guests: 50,
      price: 1000,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const staleSource = await booking(null);
  await pool.query(
    "UPDATE packages SET updated_at = updated_at + interval '1 second' WHERE id = $1",
    [source.id],
  );
  await rejected(
    staleSource.id,
    () =>
      call(`/admin/booking-requests/${staleSource.id}/custom-package`, "POST", {
        ...proposalContent,
        sourcePackageId: source.id,
        expectedUpdatedAt: source.updated_at.toISOString(),
        expectedBookingUpdatedAt: staleSource.updatedAt,
      }),
    "Booking or package changed. Refresh and try again",
  );

  const staleCustom = await booking(null);
  const custom = await read(
    await call(
      `/admin/booking-requests/${staleCustom.id}/custom-package`,
      "POST",
      {
        ...proposalContent,
        expectedBookingUpdatedAt: staleCustom.updatedAt,
      },
    ),
    200,
  );
  await pool.query(
    "UPDATE packages SET updated_at = updated_at + interval '1 second' WHERE id = $1",
    [custom.package.id],
  );
  await rejected(
    staleCustom.id,
    () =>
      call(
        `/admin/booking-requests/${staleCustom.id}/custom-package`,
        "PATCH",
        {
          ...proposalContent,
          expectedUpdatedAt: custom.package.updatedAt,
          expectedBookingUpdatedAt: custom.bookingRequest.updatedAt,
        },
      ),
    "Booking or package changed. Refresh and try again",
  );
});

test("booking closure and writes serialize on the booking lock", async () => {
  for (const operation of matrixOperations) {
    const fixture = await matrixFixture(operation);
    const before = await matrixSnapshot(fixture.id);
    const client = await pool.connect();
    let pending: Promise<Response> | undefined;

    try {
      await client.query("BEGIN");
      const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0]
        .pid;
      // Preserve the revision to exercise the locked status recheck, including
      // custom-package writes that performed their first check before the lock.
      await client.query(
        "UPDATE booking_requests SET status = 'declined' WHERE id = $1",
        [fixture.id],
      );
      pending = Promise.resolve(fixture.invoke());
      const deadline = Date.now() + 10000;
      let blocked = false;

      while (Date.now() < deadline && !blocked) {
        const result = await pool.query(
          "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked",
          [pid],
        );
        blocked = result.rows[0].blocked;

        if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
      }

      assert.ok(blocked, `${operation} did not wait for the booking lock`);
      await client.query("COMMIT");
      const response = await pending;
      assert.equal(
        response.status,
        409,
        `${operation}: ${await response.clone().text()}`,
      );
      const after = await matrixSnapshot(fixture.id);
      assert.deepEqual(
        after,
        { ...before, booking: { ...before.booking, status: "declined" } },
        `${operation} committed effects after closure`,
      );
    } finally {
      await client.query("ROLLBACK");
      client.release();

      if (pending) await pending;
    }

    // The inverse ordering: the write commits while open, then closure keeps it as history.
    const earlier = await matrixFixture(operation);
    const response = await earlier.invoke();
    assert.equal(
      response.status,
      200,
      `${operation}: ${await response.clone().text()}`,
    );
    const beforeClose = await matrixSnapshot(earlier.id);
    await read(
      await call(`/admin/booking-requests/${earlier.id}/status`, "PATCH", {
        status: "declined",
        reason: "Request closed after preparation",
      }),
      200,
    );
    const afterClose = await matrixSnapshot(earlier.id);
    assert.deepEqual(afterClose.proposals, beforeClose.proposals);
    assert.deepEqual(afterClose.quotations, beforeClose.quotations);
    assert.deepEqual(afterClose.messages, beforeClose.messages);
  }
});

test("quotation and package histories paginate independently without losing current versions", async () => {
  const b = await booking();
  const current = await send(b.id);
  await pool.query(
    `INSERT INTO quotations (booking_request_id,version,currency,base_amount_minor,total_amount_minor,items,status,created_by,sent_at,offered_package_id,adjustments_reviewed,event_scope)
    SELECT q.booking_request_id, n, q.currency, q.base_amount_minor, q.total_amount_minor, q.items,
      'superseded', q.created_by, now(), q.offered_package_id, true, q.event_scope
    FROM quotations q CROSS JOIN generate_series(2, 35) n WHERE q.id = $1`,
    [current.id],
  );
  const base = `/admin/booking-requests/${b.id}/quotations?limit=10`;
  const first = await read(await call(base), 200);
  assert.equal(first.quotations.length, 10);
  assert.equal(first.currentOffer.id, current.id);
  assert.ok(first.nextCursor);
  const second = await read(
    await call(`${base}&cursor=${encodeURIComponent(first.nextCursor)}`),
    200,
  );
  assert.equal(second.quotations[0].version, 25);
  assert.equal(second.currentOffer.id, current.id);
  const removedId = first.quotations.at(-1).id;
  await pool.query("DELETE FROM quotations WHERE id = $1", [removedId]);
  const repeated = await read(
    await call(`${base}&cursor=${encodeURIComponent(first.nextCursor)}`),
    200,
  );
  assert.deepEqual(
    repeated.quotations.map((q: any) => q.id),
    second.quotations.map((q: any) => q.id),
  );
  const exact = await read(
    await call(
      `/admin/booking-requests/${b.id}/quotations?quotationId=${current.id}`,
    ),
    200,
  );
  assert.deepEqual(
    exact.quotations.map((q: any) => q.id),
    [current.id],
  );
  const customer = await read(
    await call(
      `/booking-requests/${b.id}/quotations?limit=10`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.ok(customer.quotations.every((q: any) => q.status !== "draft"));
  assert.equal(customer.currentOffer.id, current.id);
  await read(
    await call(
      `/booking-requests/${b.id}/quotations?cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      customerCookie,
    ),
    400,
  );
  await read(
    await call(
      `/booking-requests/${b.id}/quotations`,
      "GET",
      undefined,
      otherCookie,
    ),
    404,
  );
  const another = await booking();
  await read(
    await call(
      `/admin/booking-requests/${another.id}/quotations?cursor=${encodeURIComponent(first.nextCursor)}`,
    ),
    400,
  );

  const pkg = (
    await read(await call(`/admin/booking-requests/${b.id}/package`), 200)
  ).package;
  await pool.query(
    `INSERT INTO audit_events(organizer_id, action, entity_type, entity_id, metadata, created_at)
    SELECT booking.organizer_id, 'booking.custom_package_updated', 'booking_request', booking.id, $2::jsonb,
      '2098-01-01T00:00:00.123000Z'::timestamptz + (n / 2) * interval '1 microsecond'
    FROM generate_series(1, 34) n
    JOIN booking_requests booking ON booking.id = $1`,
    [b.id, JSON.stringify({ before: pkg, after: pkg })],
  );
  const invalidPosition = Buffer.from(
    JSON.stringify({
      version: 1,
      scope: JSON.stringify(["private-package-history", b.id]),
      position: { createdAt: "2026-99-99T00:00:00.000001Z", id: randomUUID() },
    }),
  ).toString("base64url");
  await read(
    await call(
      `/admin/booking-requests/${b.id}/package-history?cursor=${invalidPosition}`,
    ),
    400,
  );
  const historyBase = `/admin/booking-requests/${b.id}/package-history?limit=10`;
  const historyFirst = await read(await call(historyBase), 200);
  const historySecond = await read(
    await call(
      `${historyBase}&cursor=${encodeURIComponent(historyFirst.nextCursor)}`,
    ),
    200,
  );
  assert.equal(historyFirst.history.length, 10);
  assert.equal(historySecond.history.length, 10);
  assert.equal(
    new Set(
      [...historyFirst.history, ...historySecond.history].map(
        (row: any) => row.id,
      ),
    ).size,
    20,
  );
  await pool.query("DELETE FROM audit_events WHERE id = $1", [
    historyFirst.history.at(-1).id,
  ]);
  const afterDeletion = await read(
    await call(
      `${historyBase}&cursor=${encodeURIComponent(historyFirst.nextCursor)}`,
    ),
    200,
  );
  assert.deepEqual(
    afterDeletion.history.map((row: any) => row.id),
    historySecond.history.map((row: any) => row.id),
  );
  await read(
    await call(
      `/admin/booking-requests/${another.id}/package-history?cursor=${encodeURIComponent(historyFirst.nextCursor)}`,
    ),
    400,
  );
  await read(await call(historyBase, "GET", undefined, customerCookie), 403);
});

test("package-less inquiries require a proposal and support private custom packages", async () => {
  const b = await booking(null);
  assert.equal(b.packageId, null);
  await read(await call(`${quotationPath(b.id)}/prepare`), 409);
  assert.deepEqual(
    (await read(await call(`/admin/booking-requests/${b.id}/quotations`), 200))
      .quotations,
    [],
  );
  const result = await read(
    await call(`/admin/booking-requests/${b.id}/custom-package`, "POST", {
      name: "Private proposal",
      description: "Custom",
      maxGuests: 50,
      price: { kind: "fixed", currency: "PHP", amountMinor: 100000 },
      sections: [],
      expectedBookingUpdatedAt: b.updatedAt,
    }),
    200,
  );
  assert.equal(result.bookingRequest.packageId, null);
  assert.equal(result.package.packageType, "custom");
  assert.equal(
    (
      await call(
        `/packages/${result.package.id}`,
        "GET",
        undefined,
        customerCookie,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await call(
        `/booking-requests/${b.id}/package`,
        "GET",
        undefined,
        otherCookie,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await call(`/admin/booking-requests/${b.id}/package`, "POST", {
        packageId,
        expectedBookingUpdatedAt: result.bookingRequest.updatedAt,
      })
    ).status,
    409,
  );
  const history = await read(
    await call(`/admin/booking-requests/${b.id}/package-history`),
    200,
  );
  assert.equal(history.history[0].before, null);
  const prepared = await prepare(result.bookingRequest.id);
  assert.equal(prepared.packageId, result.package.id);
});

test("catalog attachment and scratch proposal serialize on the same inquiry", async () => {
  const b = await booking(null);
  const [catalog, custom] = await Promise.all([
    call(`/admin/booking-requests/${b.id}/package`, "POST", {
      packageId,
      expectedBookingUpdatedAt: b.updatedAt,
    }),
    call(`/admin/booking-requests/${b.id}/custom-package`, "POST", {
      name: "Concurrent proposal",
      maxGuests: 50,
      price: { kind: "fixed", currency: "PHP", amountMinor: 100000 },
      sections: [],
      expectedBookingUpdatedAt: b.updatedAt,
    }),
  ]);
  assert.deepEqual([catalog.status, custom.status].sort(), [200, 409]);
  const row = await db
    .selectFrom("booking_requests")
    .select("package_id")
    .where("id", "=", b.id)
    .executeTakeFirstOrThrow();
  const privatePackages = await db
    .selectFrom("packages")
    .select("id")
    .where("custom_for_booking_request_id", "=", b.id)
    .execute();
  assert.equal(row.package_id === packageId, catalog.status === 200);
  assert.equal(privatePackages.length, custom.status === 200 ? 1 : 0);
  const current = await read(
    await call(`/admin/booking-requests/${b.id}/package`),
    200,
  );
  assert.equal(
    current.package.id,
    catalog.status === 200 ? packageId : privatePackages[0].id,
  );
});

function includedService(serviceId: string): CatalogSection[] {
  return [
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
          media: null,
          alt: "",
          caption: "",
          autoplay: false,
          serviceTerms: { includedHours: 2, hourlyRatePesos: 750 },
        },
      ],
    },
  ];
}

const fixedPricing = {
  fixedPricePesos: 16000,
  hourlyRatePesos: 2200,
  includedHours: 8,
};

const hourlyPricing = {
  fixedPricePesos: null,
  hourlyRatePesos: 650,
  includedHours: null,
};

const addOnsPath = (bookingId: string) =>
  `/admin/booking-requests/${bookingId}/addons`;

async function quotationAddonsFixture() {
  const suffix = randomUUID().slice(0, 8);

  const [fixed, hourly, included] = await db
    .insertInto("services")
    .values(
      [
        { name: "Workshop audio", pricing: fixedPricing },
        { name: "Extra lighting", pricing: hourlyPricing },
        { name: "Included support", pricing: hourlyPricing },
      ].map(({ name, pricing }) => ({
        name: `${name} ${suffix}`,
        slug: `quote-addon-${randomUUID()}`,
        description: "Quotation add-on fixture",
        fixed_price_pesos: pricing.fixedPricePesos,
        hourly_rate_pesos: pricing.hourlyRatePesos,
        included_hours: pricing.includedHours,
      })),
    )
    .returning(["id", "name", "updated_at"])
    .execute();

  const catalog = await db
    .insertInto("packages")
    .values({
      name: `Manual booking package ${suffix}`,
      slug: `manual-booking-${randomUUID()}`,
      price: 1000,
      max_guests: 100,
      canvas: JSON.stringify(
        includedService(included.id).map((section) => ({
          ...section,
          widgets: section.widgets.map(({ media: _media, ...widget }) => ({
            ...widget,
            mediaId: null,
          })),
        })),
      ),
    })
    .returning(["id", "updated_at"])
    .executeTakeFirstOrThrow();

  const { bookingRequest: b } = await read(
    await call(
      "/booking-requests",
      "POST",
      {
        packageId: catalog.id,
        packageUpdatedAt: catalog.updated_at.toISOString(),
        eventType: "Birthday",
        requestedDays: [{ date: "2099-04-01" }],
        timeZone: "Asia/Manila",
        contactName: "Customer",
        phoneNumber: "09123456789",
        requestedAddons: [
          {
            serviceId: fixed.id,
            serviceUpdatedAt: fixed.updated_at.toISOString(),
            hours: 5,
          },
          {
            serviceId: hourly.id,
            serviceUpdatedAt: hourly.updated_at.toISOString(),
            hours: 3,
          },
        ],
      },
      customerCookie,
    ),
    201,
  );

  await db
    .insertInto("event_services")
    .values(
      [fixed, hourly].map((service) => ({
        organizer_id: b.organizerId,
        booking_request_id: b.id,
        event_day_id: b.eventDays[0].id,
        service_id: service.id,
        service_name: service.name,
        requested_hours: service.id === fixed.id ? 13 : 3,
        added_by: "organizer",
      })),
    )
    .execute();

  return { b, catalog, fixed, hourly, included };
}

test("preparation is admin-only, repeatable, and creates no records", async () => {
  const b = await booking();
  const path = quotationPath(b.id);
  const before = await matrixSnapshot(b.id);

  await read(await call(`${path}/prepare`, "GET", undefined, ""), 401);
  await read(
    await call(`${path}/prepare`, "GET", undefined, customerCookie),
    403,
  );
  const prepared = await prepare(b.id);
  assert.equal(prepared.bookingRequestId, b.id);
  assert.equal(prepared.expectedBookingUpdatedAt, b.updatedAt);
  assert.equal(prepared.packageId, packageId);
  assert.equal(prepared.currentOffer, null);
  assert.equal(prepared.baseAmountMinor, 0);
  assert.ok(prepared.expectedScopeRevision);
  assert.ok(prepared.expectedPricingRevision);
  assert.equal(prepared.items.length, 1);
  assert.equal(prepared.items[0].type, "package");
  assert.equal(prepared.items[0].amountMinor, 100000);
  assert.deepEqual(await prepare(b.id), prepared);
  await read(await sendRequest(b.id, sendInput(prepared), customerCookie), 403);

  // Retired routes cannot create, save, revise or deliver a persisted draft.
  const quoteId = randomUUID();
  assert.equal(
    (await call(path, "POST", { expectedUpdatedAt: b.updatedAt })).status,
    404,
  );

  for (const [suffix, method] of [
    ["", "PATCH"],
    ["/revision", "POST"],
    ["/send", "POST"],
  ]) {
    assert.equal(
      (await call(`/admin/quotations/${quoteId}${suffix}`, method, {})).status,
      404,
    );
  }

  assert.deepEqual(await matrixSnapshot(b.id), before);
});

test("a send commits one offer, exact conversation message and audit across concurrent retries", async () => {
  const b = await booking();
  const input = sendInput(await prepare(b.id));
  const [first, retry] = await Promise.all([
    sendRequest(b.id, input),
    sendRequest(b.id, input),
  ]);
  const { quotation } = await read(first, 200);
  assert.deepEqual(await read(retry, 200), { quotation });
  assert.equal(quotation.id, input.requestId);
  assert.equal(quotation.version, 1);
  assert.equal(quotation.status, "sent");
  assert.equal(quotation.previousQuotationId, null);
  assert.equal(quotation.createdBy, adminId);
  assert.deepEqual(
    quotation.scope.days.map((day: { date: string }) => day.date),
    ["2099-01-01", "2099-01-03"],
  );
  assert.equal(quotation.scope.guestCount, 22);

  const after = await matrixSnapshot(b.id);
  assert.deepEqual(after.quotations[0].event_scope, quotation.scope);
  assert.deepEqual(
    after.days.map((day: { status: string }) => day.status),
    ["requested", "requested"],
  );
  assert.equal(after.quotations.length, 1);
  assert.equal(after.messages.length, 1);
  assert.equal(after.messages[0].quotation_id, quotation.id);
  assert.equal(after.messages[0].sender_id, adminId);
  assert.equal(after.messages[0].conversation_id, after.conversations[0].id);
  assert.equal(after.conversations[0].ai_enabled, true);
  assert.equal(after.conversations[0].ai_version, 0);

  const events = after.audits.filter(
    (row: { entity_id: string }) => row.entity_id === quotation.id,
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].action, "quotation.sent");
  assert.equal(events[0].actor_id, adminId);
  assert.equal(after.booking.status, "under_review");

  await read(
    await sendRequest(b.id, { ...input, items: [manual("add", 1000)] }),
    409,
  );
  await read(await sendRequest(b.id, input, secondAdminCookie), 409);
  assert.deepEqual(await matrixSnapshot(b.id), after);

  // The customer can read the exact delivered offer and sends feedback in chat.
  const quotePath = `/quotations/${quotation.id}`;
  assert.deepEqual(
    await read(await call(quotePath, "GET", undefined, customerCookie), 200),
    { quotation },
  );
  await read(await call(quotePath, "GET", undefined, otherCookie), 404);

  for (const action of ["accept", "revision"]) {
    assert.equal(
      (await call(`${quotePath}/${action}`, "POST", {}, customerCookie)).status,
      404,
    );
  }

  await read(
    await call(
      "/messages/conversation/messages",
      "POST",
      {
        body: "Please change the offer.",
        conversationId: after.conversations[0].id,
      },
      customerCookie,
    ),
    201,
  );
  const feedback = await matrixSnapshot(b.id);
  assert.equal(feedback.conversations[0].ai_enabled, true);
  assert.equal(feedback.conversations[0].ai_version, 0);
  assert.deepEqual(feedback.quotations, after.quotations);
  assert.equal(feedback.messages.length, 2);
  assert.deepEqual(feedback.audits, after.audits);
});

test("only one of two competing revisions sends and supersedes the current offer", async () => {
  const b = await booking();
  const first = await send(b.id);
  const before = await matrixSnapshot(b.id);
  const prepared = await prepare(b.id);
  assert.equal(prepared.currentOffer?.id, first.id);
  assert.deepEqual(await matrixSnapshot(b.id), before);
  await read(await sendRequest(b.id, sendInput(prepared, [], null)), 400);
  assert.deepEqual(await matrixSnapshot(b.id), before);

  const left = sendInput(
    prepared,
    [manual("deduct", 1500)],
    "Early booking discount",
  );
  const right = sendInput(prepared, [manual("add", 5000)], "Delivery fee");
  const responses = await Promise.all([
    sendRequest(b.id, left, secondAdminCookie),
    sendRequest(b.id, right),
  ]);
  assert.deepEqual(
    responses.map((response) => response.status).sort(),
    [200, 409],
  );

  const winner = responses.find((response) => response.status === 200);

  assert.ok(winner);
  const { quotation } = await read(winner, 200);
  assert.equal(quotation.version, 2);
  assert.equal(quotation.previousQuotationId, first.id);
  const successfulInput = quotation.id === left.requestId ? left : right;
  assert.equal(quotation.revisionReason, successfulInput.revisionReason);
  const snapshot = await matrixSnapshot(b.id);
  assert.equal(snapshot.messages.length, 2);
  assert.equal(snapshot.quotations.length, 2);
  assert.equal(
    snapshot.quotations.find((row: Quotation) => row.id === first.id).status,
    "superseded",
  );
  assert.equal(
    snapshot.quotations.find((row: Quotation) => row.id === quotation.id)
      .status,
    "sent",
  );
  assert.equal(
    snapshot.messages.find(
      (row: { quotation_id: string }) => row.quotation_id === quotation.id,
    ).sender_id,
    quotation.createdBy,
  );
  const customerHistory = await read(
    await call(
      `/booking-requests/${b.id}/quotations`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(customerHistory.currentOffer.id, quotation.id);
  assert.deepEqual(
    customerHistory.quotations.map((q: Quotation) => [q.id, q.status]),
    [
      [quotation.id, "sent"],
      [first.id, "superseded"],
    ],
  );
});

function manual(direction: "add" | "deduct", amountMinor: number) {
  return {
    id: randomUUID(),
    direction,
    kind: direction === "add" ? ("addition" as const) : ("deduction" as const),
    description: direction === "add" ? "Transport fee" : "Event discount",
    amountMinor,
    serviceId: null,
  };
}

function normalized(
  item: ReturnType<typeof manual> & { eventDayId?: string | null },
) {
  return {
    id: item.id,
    type: "adjustment",
    catalogItemId: null,
    description: item.description,
    direction: item.direction,
    amountMinor: item.amountMinor,
    eventDayIds: item.eventDayId ? [item.eventDayId] : [],
  };
}

function organizerInquiry(bookingId: string) {
  return async (path: string, status: number, body?: unknown) => {
    const response = await call(
      `/organizer-operations/inquiries/${bookingId}${path}`,
      body === undefined ? "GET" : "POST",
      body,
      adminCookie,
      { "X-Organizer-Slug": "test-organizer" },
    );

    return read(response, status);
  };
}

function organizerQuoteInput(
  prepared: QuotationPreparation,
  items: SendQuotationInput["items"],
) {
  const { requestId: _requestId, ...input } = sendInput(prepared, items);

  return {
    ...input,
    expectedScopeRevision: prepared.expectedScopeRevision,
    expectedDraftRevision: prepared.draft?.revision ?? null,
  };
}

async function removeRequestedDay(
  inquiry: ReturnType<typeof organizerInquiry>,
  dayId: string,
) {
  const workflow = await inquiry("/workflow", 200);
  await inquiry("/workflow", 200, {
    requestId: randomUUID(),
    expectedRevision: workflow.revision,
    expectedBookingRevision: workflow.bookingRevision,
    action: { kind: "remove_day", dayId },
  });
}

test("a day adjustment survives draft reopen and delivery and keeps its sent history", async () => {
  const b = await booking();
  const inquiry = organizerInquiry(b.id);
  const { preparation } = await inquiry("/quotations/prepare", 200);
  assert.equal(preparation.scope.days.length, 2);
  const eventDayId = preparation.scope.days[0].id;
  const items = [
    { ...manual("add", 3000), eventDayId },
    { ...manual("deduct", 500), eventDayId: null },
    manual("add", 1000),
  ];
  const { draft } = await inquiry(
    "/quotations/draft",
    200,
    organizerQuoteInput(preparation, items),
  );
  const { preparation: reopened } = await inquiry("/quotations/prepare", 200);
  assert.deepEqual(reopened.draft, draft);
  assert.deepEqual(reopened.draft.items, items.map(normalized));

  const delivery = {
    ...organizerQuoteInput(reopened, reopened.draft.items),
    requestId: randomUUID(),
  };
  const { quotation } = await inquiry("/quotations/send", 200, delivery);
  assert.deepEqual(quotation.items.slice(1), items.map(normalized));
  assert.equal(quotation.totalAmountMinor, 103500);
  const stored = await pool.query<{ items: typeof items }>(
    "SELECT items FROM quotations WHERE id = $1",
    [quotation.id],
  );
  assert.deepEqual(stored.rows[0]?.items, quotation.items);
  await assert.rejects(
    pool.query(
      "UPDATE quotations SET items = jsonb_set(items, '{0,eventDayId}', to_jsonb($2::text)) WHERE id = $1",
      [quotation.id, "invalid-uuid"],
    ),
    { code: "23514", constraint: "quotations_items_check" },
  );

  await assert.rejects(
    pool.query(
      "UPDATE quotations SET items = jsonb_set(items, '{0,eventDayId}', to_jsonb($2::text)) WHERE id = $1",
      [quotation.id, "12345678-4321-0000-0000-123456789abc"],
    ),
    { code: "23514", constraint: "quotations_items_check" },
  );
  await assert.rejects(
    pool.query(
      "UPDATE quotations SET items = jsonb_set(items, '{0,serviceId}', to_jsonb($2::text)) WHERE id = $1",
      [quotation.id, randomUUID()],
    ),
    { code: "23514", constraint: "quotations_items_check" },
  );

  await removeRequestedDay(inquiry, eventDayId);
  assert.deepEqual(
    (await inquiry("/quotations/send", 200, delivery)).quotation,
    quotation,
  );
  const { preparation: current } = await inquiry("/quotations/prepare", 200);
  assert.deepEqual(current.scope.days, preparation.scope.days.slice(1));
  assert.equal(current.draft, null);

  const { quotation: delivered } = await read(
    await call(`/quotations/${quotation.id}`, "GET", undefined, customerCookie),
    200,
  );
  assert.deepEqual(delivered.items, quotation.items);
  assert.deepEqual(delivered.scope.days, preparation.scope.days);
  assert.equal(delivered.totalAmountMinor, quotation.totalAmountMinor);
});

test("draft and send reject unknown, foreign and removed day IDs without writing", async (t) => {
  const b = await booking();
  const inquiry = organizerInquiry(b.id);
  const { preparation } = await inquiry("/quotations/prepare", 200);
  const { preparation: other } = await organizerInquiry((await booking()).id)(
    "/quotations/prepare",
    200,
  );
  const removedDayId = preparation.scope.days[0].id;
  await removeRequestedDay(inquiry, removedDayId);
  const { preparation: current } = await inquiry("/quotations/prepare", 200);
  assert.deepEqual(current.scope.days, preparation.scope.days.slice(1));
  const { draft } = await inquiry(
    "/quotations/draft",
    200,
    organizerQuoteInput(current, [manual("add", 1000)]),
  );
  const before = await matrixSnapshot(b.id);

  for (const [label, eventDayId] of [
    ["unknown", randomUUID()],
    ["foreign", other.scope.days[0].id],
    ["removed", removedDayId],
  ] as const) {
    await t.test(label, async () => {
      const items = [{ ...manual("add", 3000), eventDayId }];
      const { preparation: forDraft } = await inquiry(
        "/quotations/prepare",
        200,
      );
      await inquiry(
        "/quotations/draft",
        400,
        organizerQuoteInput(forDraft, items),
      );

      const { preparation: forSend } = await inquiry(
        "/quotations/prepare",
        200,
      );
      assert.deepEqual(forSend.draft, draft);
      await inquiry("/quotations/send", 400, {
        ...organizerQuoteInput(forSend, items),
        requestId: randomUUID(),
      });
      const { preparation: after } = await inquiry("/quotations/prepare", 200);
      assert.deepEqual(after, forDraft);
      assert.deepEqual(await matrixSnapshot(b.id), before);
    });
  }
});

test("send rejects stale booking, package and offer revisions without partial writes", async () => {
  const b = await booking();
  const prepared = await prepare(b.id);
  const input = sendInput(prepared);
  let before = await matrixSnapshot(b.id);

  for (const invalid of [
    { ...input, expectedBookingUpdatedAt: "1900-01-01T00:00:00Z" },
    { ...input, expectedPackageUpdatedAt: "1900-01-01T00:00:00Z" },
    { ...input, packageId: randomUUID() },
    {
      ...input,
      currentOffer: {
        id: randomUUID(),
        updatedAt: prepared.expectedBookingUpdatedAt,
      },
    },
  ]) {
    await read(await sendRequest(b.id, invalid), 409);
  }

  await read(
    await sendRequest(b.id, { ...input, revisionReason: "No prior offer" }),
    400,
  );
  assert.deepEqual(await matrixSnapshot(b.id), before);

  const first = await send(b.id, input);
  const replacement = sendInput(await prepare(b.id));
  before = await matrixSnapshot(b.id);
  await read(
    await sendRequest(b.id, {
      ...replacement,
      currentOffer: { id: first.id, updatedAt: "1900-01-01T00:00:00Z" },
    }),
    409,
  );
  assert.deepEqual(await matrixSnapshot(b.id), before);

  const other = await booking();
  await read(
    await sendRequest(other.id, {
      ...sendInput(await prepare(other.id)),
      requestId: input.requestId,
    }),
    409,
  );
  assert.equal((await matrixSnapshot(other.id)).quotations.length, 0);
});

test("manual fees and discounts retain the bounds and cannot carry service references", async () => {
  const b = await booking();
  const prepared = await prepare(b.id);
  const fee = manual("add", 3000);
  const discount = manual("deduct", 500);
  const before = await matrixSnapshot(b.id);

  for (const items of [
    [{ ...fee, serviceId: randomUUID() }],
    [{ ...fee, amountMinor: 1.5 }],
    [{ ...fee, description: " " }],
    [fee, { ...discount, id: fee.id.toUpperCase() }],
    Array.from({ length: MAX_QUOTATION_ITEMS + 1 }, () => manual("add", 100)),
    [manual("deduct", 100001)],
    [manual("add", MAX_QUOTATION_AMOUNT_MINOR)],
  ]) {
    await read(await sendRequest(b.id, { ...sendInput(prepared), items }), 400);
  }

  assert.deepEqual(await matrixSnapshot(b.id), before);
  const q = await send(b.id, sendInput(prepared, [fee, discount]));
  assert.deepEqual(q.items.slice(1), [fee, discount].map(normalized));
  assert.equal(q.totalAmountMinor, 102500);
  assert.deepEqual((await prepare(b.id)).items, q.items);
});

test("a legacy saved draft stays intact and the last delivered offer stays current", async () => {
  const b = await booking();
  const first = await send(
    b.id,
    sendInput(await prepare(b.id), [manual("add", 900)]),
  );
  await pool.query(
    "UPDATE quotations SET status = 'superseded', superseded_at = now() WHERE id = $1",
    [first.id],
  );
  const legacy = (
    await pool.query(
      `INSERT INTO quotations (booking_request_id, version, currency, base_amount_minor, total_amount_minor,
       status, created_by, offered_package_id, adjustments_reviewed, previous_quotation_id, revision_reason)
     VALUES ($1, 2, 'PHP', 99000, 99000, 'draft', $2, $3, false, $4, 'Abandoned preparation')
     RETURNING id`,
      [b.id, adminId, packageId, first.id],
    )
  ).rows[0].id;
  const before = await matrixSnapshot(b.id);

  for (const [path, cookie] of [
    [quotationPath(b.id), adminCookie],
    [`/booking-requests/${b.id}/quotations`, customerCookie],
  ]) {
    const history = await read(await call(path, "GET", undefined, cookie), 200);
    assert.equal(history.currentOffer.id, first.id);
    assert.deepEqual(
      history.quotations.map((q: Quotation) => q.id),
      [first.id],
    );
    assert.equal("currentDraft" in history, false);
  }

  await read(
    await call(`/quotations/${legacy}`, "GET", undefined, customerCookie),
    404,
  );
  const prepared = await prepare(b.id);
  assert.equal(prepared.currentOffer?.id, first.id);
  assert.deepEqual(prepared.items, first.items);
  assert.deepEqual(await matrixSnapshot(b.id), before);
  const replacement = await send(
    b.id,
    sendInput(prepared, [], "Replace delivered offer"),
  );
  assert.equal(replacement.version, 3);
  assert.equal(replacement.previousQuotationId, first.id);
  const after = await matrixSnapshot(b.id);
  assert.deepEqual(
    after.quotations.find((row: Quotation) => row.id === legacy),
    before.quotations.find((row: Quotation) => row.id === legacy),
  );
});

test("missing conversation and a message insertion failure roll back the entire send", async () => {
  const without = await booking();
  await db
    .deleteFrom("conversations")
    .where("booking_request_id", "=", without.id)
    .execute();
  const absent = await matrixSnapshot(without.id);
  await read(
    await sendRequest(without.id, sendInput(await prepare(without.id))),
    409,
  );
  assert.deepEqual(await matrixSnapshot(without.id), absent);

  const b = await booking();
  const first = await send(b.id);
  const replacement = sendInput(await prepare(b.id));
  const pending = {
    reason: "needs_admin_review",
    summary: "The customer needs a quotation.",
    pending: true,
  };
  await db
    .updateTable("conversations")
    .set({ ai_handoff: pending, ai_enabled: false, ai_version: 1 })
    .where("booking_request_id", "=", b.id)
    .execute();
  const before = await matrixSnapshot(b.id);
  await pool.query(
    "CREATE FUNCTION reject_quote_message_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.quotation_id IS NOT NULL THEN RAISE EXCEPTION 'fixture delivery failure'; END IF; RETURN NEW; END $$",
  );
  await pool.query(
    "CREATE TRIGGER reject_quote_message_test BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION reject_quote_message_test()",
  );

  try {
    assert.equal((await sendRequest(b.id, replacement)).status, 500);
    assert.deepEqual(await matrixSnapshot(b.id), before);
    assert.equal((await prepare(b.id)).currentOffer?.id, first.id);
  } finally {
    await pool.query("DROP TRIGGER reject_quote_message_test ON messages");
    await pool.query("DROP FUNCTION reject_quote_message_test()");
  }

  const sent = await send(b.id, replacement);
  assert.equal(sent.previousQuotationId, first.id);
  const current = await matrixSnapshot(b.id);
  assert.equal(current.conversations[0].ai_enabled, false);
  assert.equal(current.conversations[0].ai_version, 1);
  assert.deepEqual(current.conversations[0].ai_handoff, pending);
  assert.equal(current.messages.length, 2);
});

test("Planning assignments price once per service and ignore legacy offers", async () => {
  const { b, fixed, hourly, included } = await quotationAddonsFixture();
  const prepared = await prepare(b.id);
  assert.equal(prepared.baseAmountMinor, 0);
  assert.equal(prepared.items.length, 3);

  const lines = prepared.items.filter((item) => item.type === "service");

  assert.equal(lines.length, 2);

  const fixedLine = lines.find((item) => item.catalogItemId === fixed.id)!;

  const hourlyLine = lines.find((item) => item.catalogItemId === hourly.id)!;

  assert.equal(fixedLine.amountMinor, 2700000);
  assert.equal(hourlyLine.amountMinor, 195000);
  assert.ok(!lines.some((item) => item.catalogItemId === included.id));
  const sent = await send(b.id, sendInput(prepared));
  assert.equal(sent.totalAmountMinor, 2995000);
  assert.deepEqual(sent.items, prepared.items);
});

test("an issued legacy offer retains its rates and requires a revision after an add-on edit", async () => {
  const { b, catalog, fixed, hourly, included } =
    await quotationAddonsFixture();
  await db
    .insertInto("event_services")
    .values({
      organizer_id: b.organizerId,
      booking_request_id: b.id,
      service_id: included.id,
      service_name: included.name,
      offer: JSON.stringify({ ...hourlyPricing, totalHours: 5 }),
      added_by: "organizer",
    })
    .execute();
  const prepared = await prepare(b.id);
  const fixedOffer = serviceById<ReviewedBookingService>(
    b.requestedServices,
    fixed.id,
  );
  const hourlyOffer = serviceById<ReviewedBookingService>(
    b.requestedServices,
    hourly.id,
  );
  const firstDay = prepared.scope!.days[0]!.id;
  const fee = { ...manual("add", 50000), eventDayId: firstDay };
  const legacyItems = [
    {
      id: fixedOffer.id,
      kind: "addition",
      direction: "add",
      description: fixed.name,
      amountMinor: 2700000,
      serviceId: fixed.id,
      addon: {
        source: {
          packageId: catalog.id,
          addonId: fixedOffer.id,
          fixedPriceMinor: 1600000,
          includedHours: 8,
          hourlyRateMinor: 220000,
        },
        fixedPriceOverrideMinor: null,
        hourlyRateOverrideMinor: null,
        hours: 5,
        totalHours: 13,
      },
    },
    {
      id: hourlyOffer.id,
      kind: "addition",
      direction: "add",
      description: hourly.name,
      amountMinor: 195000,
      serviceId: hourly.id,
      addon: {
        source: {
          packageId: catalog.id,
          addonId: hourlyOffer.id,
          fixedPriceMinor: null,
          includedHours: null,
          hourlyRateMinor: 65000,
        },
        fixedPriceOverrideMinor: null,
        hourlyRateOverrideMinor: null,
        hours: 3,
        totalHours: 3,
      },
    },
    fee,
  ];
  const old = await db
    .insertInto("quotations")
    .values({
      booking_request_id: b.id,
      version: 1,
      status: "sent",
      sent_at: new Date(),
      created_by: adminId,
      offered_package_id: catalog.id,
      base_amount_minor: 100000,
      total_amount_minor: 3045000,
      items: JSON.stringify(legacyItems),
      event_scope: JSON.stringify(prepared.scope),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const inquiry = organizerInquiry(b.id);
  assert.equal((await inquiry("/confirmation", 200)).currentQuote.id, old.id);
  await read(
    await call(`${addOnsPath(b.id)}/${fixedOffer.id}`, "PATCH", {
      expectedBookingUpdatedAt: prepared.expectedBookingUpdatedAt,
      totalHours: 10,
      pricing: { ...fixedPricing, hourlyRatePesos: 3000 },
    }),
    200,
  );
  assert.equal((await inquiry("/confirmation", 200)).currentQuote, null);

  await db
    .updateTable("services")
    .set({ hourly_rate_pesos: 3500 })
    .where("id", "=", fixed.id)
    .execute();
  const revision = await send(b.id, sendInput(await prepare(b.id), [fee]));
  assert.equal(revision.totalAmountMinor, 3045000);
  assert.equal(
    revision.items.filter(
      (item) => item.type === "service" && item.catalogItemId === fixed.id,
    ).length,
    1,
  );
  const { quotation: historical } = await read(
    await call(`/quotations/${old.id}`, "GET", undefined, customerCookie),
    200,
  );
  assert.equal(historical.baseAmountMinor, 100000);
  assert.equal(historical.totalAmountMinor, revision.totalAmountMinor);
  assert.equal(historical.items[2].eventDayId, firstDay);
  assert.deepEqual(historical.scope, prepared.scope);
  await db
    .updateTable("packages")
    .set({ archived_at: new Date() })
    .where("id", "=", catalog.id)
    .execute();
  assert.equal((await inquiry("/confirmation", 200)).currentQuote, null);
});

test("existing service prices survive obsolete repricing flags and legacy drafts", async () => {
  const { b, fixed, hourly } = await quotationAddonsFixture();
  await db
    .updateTable("services")
    .set({
      fixed_price_pesos: 24000,
      included_hours: 5,
      hourly_rate_pesos: 1500,
    })
    .where("id", "=", fixed.id)
    .execute();
  await db
    .deleteFrom("event_services")
    .where("booking_request_id", "=", b.id)
    .where("service_id", "=", hourly.id)
    .where("event_day_id", "is not", null)
    .execute();
  await db
    .updateTable("event_services")
    .set({ requested_hours: 3 })
    .where("booking_request_id", "=", b.id)
    .where("service_id", "=", fixed.id)
    .where("event_day_id", "is not", null)
    .execute();
  const day = await db
    .insertInto("event_days")
    .values({
      booking_request_id: b.id,
      day: "2099-04-02",
      status: "requested",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("event_services")
    .values({
      organizer_id: b.organizerId,
      booking_request_id: b.id,
      event_day_id: day.id,
      service_id: fixed.id,
      service_name: fixed.name,
      requested_hours: 5,
      added_by: "organizer",
    })
    .execute();
  const prepared = await prepare(b.id);

  const line = prepared.items.find(
    (item) => item.type === "service" && item.catalogItemId === fixed.id,
  );

  assert.ok(line && line.type === "service");
  assert.equal(line.pricing.totalHours, 8);
  assert.equal(line.pricing.billableHours, 3);
  assert.equal(line.amountMinor, 2850000);
  assert.equal(line.eventDayIds.length, 2);
  const first = await send(b.id, sendInput(prepared));
  assert.equal(first.totalAmountMinor, 2950000);
  await db
    .updateTable("services")
    .set({ fixed_price_pesos: 31000 })
    .where("id", "=", fixed.id)
    .execute();
  const held = await prepare(b.id);
  assert.equal(
    held.items.find((item) => item.id === line.id)?.amountMinor,
    2850000,
  );
  assert.equal("repriceItems" in held, false);
  assert.equal("repricableItemIds" in held, false);
  await read(
    await sendRequest(b.id, { ...sendInput(held), repriceItems: [line.id] }),
    400,
  );
  const flagged = (
    await read(
      await call(`${quotationPath(b.id)}/prepare?repriceItem=${line.id}`),
      200,
    )
  ).preparation as QuotationPreparation;
  assert.equal(flagged.expectedPricingRevision, held.expectedPricingRevision);
  assert.equal(
    flagged.items.find((item) => item.id === line.id)?.amountMinor,
    line.amountMinor,
  );
  const inquiry = organizerInquiry(b.id);
  await inquiry("/quotations/draft", 400, {
    ...organizerQuoteInput(flagged, []),
    repriceItems: [line.id],
  });
  const { draft } = await inquiry(
    "/quotations/draft",
    200,
    organizerQuoteInput(flagged, []),
  );
  await pool.query(
    "UPDATE inquiry_workflows SET details = jsonb_set(details, '{quotationDraft,repriceItems}', $2::jsonb) WHERE booking_request_id = $1",
    [b.id, JSON.stringify([line.id])],
  );
  const { preparation: reopened } = await inquiry("/quotations/prepare", 200);
  assert.equal(reopened.draft.revision, draft.revision);
  assert.equal("repriceItems" in reopened.draft, false);
  assert.equal(
    reopened.items.find((item: { id: string }) => item.id === line.id)
      .amountMinor,
    line.amountMinor,
  );
  assert.equal((await inquiry("/confirmation", 200)).currentQuote.id, first.id);
  const { quotation: second } = await inquiry("/quotations/send", 200, {
    ...organizerQuoteInput(reopened, []),
    requestId: randomUUID(),
  });
  assert.equal(second.totalAmountMinor, 2950000);
  assert.equal(second.previousQuotationId, first.id);
  const historical = (
    await read(
      await call(`/quotations/${first.id}`, "GET", undefined, customerCookie),
      200,
    )
  ).quotation;
  assert.deepEqual(historical.items, first.items);
  assert.equal(historical.totalAmountMinor, 2950000);
});

test("missing Planning hours block send and stale catalog pricing requires review", async () => {
  const { b, fixed } = await quotationAddonsFixture();
  const stale = await prepare(b.id);
  await db
    .updateTable("services")
    .set({ hourly_rate_pesos: 2300 })
    .where("id", "=", fixed.id)
    .execute();
  await read(await sendRequest(b.id, sendInput(stale)), 409);
  await db
    .updateTable("event_services")
    .set({ requested_hours: null })
    .where("booking_request_id", "=", b.id)
    .where("service_id", "=", fixed.id)
    .where("event_day_id", "is not", null)
    .execute();
  const incomplete = await prepare(b.id);

  const line = incomplete.items.find(
    (item) => item.type === "service" && item.catalogItemId === fixed.id,
  );

  assert.equal(line?.amountMinor, null);
  assert.ok(incomplete.blockers?.length);
  await read(await sendRequest(b.id, sendInput(incomplete)), 400);
});

test("daily venue charges and shared lines keep each sent version exact", async () => {
  const [included, dj, lighting] = await db
    .insertInto("services")
    .values([
      {
        slug: "quote-included",
        name: "Included host",
        description: "Package inclusion",
        fixed_price_pesos: 5000,
        included_hours: 2,
        hourly_rate_pesos: 750,
      },
      {
        slug: "quote-dj",
        name: "DJ",
        description: "Fixed rate and extra hours",
        fixed_price_pesos: 6500,
        included_hours: 5,
        hourly_rate_pesos: 500,
      },
      {
        slug: "quote-lighting",
        name: "Lighting",
        description: "Hourly rate",
        hourly_rate_pesos: 800,
      },
    ])
    .returningAll()
    .execute();
  assert.ok(included && dj && lighting);

  const pkg = await db
    .insertInto("packages")
    .values({
      slug: "quote-planning-price",
      name: "Reception package",
      canvas: JSON.stringify(
        includedService(included.id).map((section) => ({
          ...section,
          widgets: section.widgets.map(({ media: _media, ...widget }) => ({
            ...widget,
            mediaId: null,
          })),
        })),
      ),
      max_guests: 100,
      price: 15000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const venue = await db
    .insertInto("venues")
    .values({
      slug: "quote-hall",
      name: "Garden Hall",
      fixed_price_pesos: 7000,
    })
    .returning(["id", "name"])
    .executeTakeFirstOrThrow();
  const b = await booking(pkg.id);
  const [firstDay, unusedDay] = b.eventDays;
  await db.deleteFrom("event_days").where("id", "=", unusedDay.id).execute();

  async function assign(dayId: string, service: typeof dj, hours: number) {
    await db
      .insertInto("event_services")
      .values({
        organizer_id: b.organizerId,
        booking_request_id: b.id,
        event_day_id: dayId,
        service_id: service.id,
        service_name: service.name,
        requested_hours: hours,
        added_by: "organizer",
      })
      .execute();
  }

  await db
    .updateTable("event_days")
    .set({
      venue_id: venue.id,
      venue_organizer_id: b.organizerId,
      venue_name: venue.name,
    })
    .where("id", "=", firstDay.id)
    .execute();
  await assign(firstDay.id, dj, 8);
  await assign(firstDay.id, included, 9);
  const fee = {
    ...normalized(manual("add", 50000)),
    type: "adjustment" as const,
    eventDayIds: [firstDay.id],
  };
  const discount = manual("deduct", 100000);
  const first = await send(
    b.id,
    sendInput(await prepare(b.id), [fee, discount]),
  );
  assert.equal(first.totalAmountMinor, 2950000);
  assert.deepEqual(
    first.items.map((item) => item.type),
    ["package", "venue", "service", "adjustment", "adjustment"],
  );
  assert.equal(
    first.scope?.days[0]?.services.find(
      (item) => item.serviceId === included.id,
    )?.hours,
    9,
  );

  const secondDay = await db
    .insertInto("event_days")
    .values({
      booking_request_id: b.id,
      day: "2099-01-04",
      status: "requested",
      venue_id: venue.id,
      venue_organizer_id: b.organizerId,
      venue_name: venue.name,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .updateTable("event_services")
    .set({ requested_hours: 3 })
    .where("event_day_id", "=", firstDay.id)
    .where("service_id", "=", dj.id)
    .execute();
  await assign(secondDay.id, dj, 5);
  const bothDays = { ...fee, eventDayIds: [firstDay.id, secondDay.id] };
  const second = await send(
    b.id,
    sendInput(await prepare(b.id), [bothDays, discount]),
  );
  assert.equal(second.totalAmountMinor, 3650000);
  assert.deepEqual(
    second.items
      .filter((item) => item.type === "venue")
      .map((item) => item.eventDayIds),
    [[firstDay.id], [secondDay.id]],
  );

  const serviceLine = second.items.find((item) => item.type === "service");

  assert.ok(serviceLine?.type === "service");
  assert.equal(serviceLine.amountMinor, 800000);
  assert.equal(serviceLine.pricing.totalHours, 8);
  assert.equal(serviceLine.pricing.billableHours, 3);
  await assert.rejects(
    pool.query(
      "UPDATE quotations SET items = items - 1, total_amount_minor = total_amount_minor - 700000 WHERE id = $1",
      [second.id],
    ),
    /must cover the planned venues/,
  );
  await assert.rejects(
    pool.query(
      "UPDATE quotations SET items = jsonb_set(items, '{1,amountMinor}', 'null'), total_amount_minor = total_amount_minor - 700000 WHERE id = $1",
      [second.id],
    ),
    { code: "23514", constraint: "quotations_delivered_addons_check" },
  );
  await assert.rejects(
    pool.query(
      "UPDATE quotations SET event_scope = event_scope #- '{days,0,services,0,hours}' WHERE id = $1",
      [second.id],
    ),
    /require numeric or null hours/,
  );

  await db
    .updateTable("venues")
    .set({ fixed_price_pesos: 9000 })
    .where("id", "=", venue.id)
    .execute();
  await db
    .updateTable("packages")
    .set({ price: 25000 })
    .where("id", "=", pkg.id)
    .execute();
  await db
    .updateTable("services")
    .set({ hourly_rate_pesos: 900 })
    .where("id", "=", dj.id)
    .execute();
  await assign(secondDay.id, lighting, 2);
  const third = await send(
    b.id,
    sendInput(await prepare(b.id), [bothDays, discount]),
  );
  assert.equal(third.totalAmountMinor, 3810000);
  assert.deepEqual(
    third.items.filter((item) =>
      ["package", "venue"].includes(item.type ?? ""),
    ),
    second.items.slice(0, 3),
  );

  for (const sent of [first, second]) {
    const { quotation } = await read(
      await call(`/quotations/${sent.id}`, "GET", undefined, customerCookie),
      200,
    );
    assert.equal(quotation.status, "superseded");
    assert.deepEqual(quotation.items, sent.items);
    assert.deepEqual(quotation.scope, sent.scope);
    assert.equal(quotation.totalAmountMinor, sent.totalAmountMinor);
  }
});

test("package-free quotations support venue-only and hourly-only Planning", async () => {
  const venueBooking = await booking(null);
  const venue = await db
    .insertInto("venues")
    .values({ slug: "quote-only-venue", name: "Terrace" })
    .returning(["id", "name"])
    .executeTakeFirstOrThrow();
  await db
    .updateTable("event_days")
    .set({
      venue_id: venue.id,
      venue_organizer_id: venueBooking.organizerId,
      venue_name: venue.name,
    })
    .where("id", "=", venueBooking.eventDays[0].id)
    .execute();
  const incomplete = await prepare(venueBooking.id);
  assert.equal(incomplete.items[0]?.amountMinor, null);
  await read(await sendRequest(venueBooking.id, sendInput(incomplete)), 400);
  await db
    .updateTable("venues")
    .set({ fixed_price_pesos: 7000 })
    .where("id", "=", venue.id)
    .execute();
  await read(await sendRequest(venueBooking.id, sendInput(incomplete)), 409);
  const venueOffer = await send(venueBooking.id);
  assert.equal(venueOffer.totalAmountMinor, 700000);
  assert.deepEqual(
    venueOffer.items.map((item) => item.type),
    ["venue"],
  );

  const serviceBooking = await booking(null);
  const service = await db
    .insertInto("services")
    .values({
      slug: "quote-hourly-only",
      name: "Lighting crew",
      description: "Hourly",
      hourly_rate_pesos: 1200,
    })
    .returning(["id", "name"])
    .executeTakeFirstOrThrow();
  await db
    .insertInto("event_services")
    .values(
      [2, 3].map((hours, i) => ({
        organizer_id: serviceBooking.organizerId,
        booking_request_id: serviceBooking.id,
        event_day_id: serviceBooking.eventDays[i].id,
        service_id: service.id,
        service_name: service.name,
        requested_hours: hours,
        added_by: "organizer",
      })),
    )
    .execute();
  const serviceOffer = await send(serviceBooking.id);
  assert.equal(serviceOffer.totalAmountMinor, 600000);
  assert.deepEqual(
    serviceOffer.items.map((item) => item.type),
    ["service"],
  );
});

test("delivery permits a full-sized adjustment payload above the ordinary booking limit", async () => {
  const b = await booking();

  const items = Array.from({ length: MAX_QUOTATION_ITEMS - 1 }, () => ({
    ...manual("add", 1),
    description: "a".repeat(MAX_QUOTATION_DESCRIPTION_LENGTH),
  }));

  const q = await send(b.id, sendInput(await prepare(b.id), items));
  assert.equal(q.items.length, MAX_QUOTATION_ITEMS);
  assert.equal(q.totalAmountMinor, 100000 + MAX_QUOTATION_ITEMS - 1);
});

test("the Edge dispatcher loads protected quotation routes and delivers through the same service", async () => {
  const { app: edge } = await import("../src/edge/server.js");
  const b = await booking();
  const service = await db
    .insertInto("services")
    .values({
      slug: "edge-booking-offer-service",
      name: "Edge booking offer service",
      description: "Synthetic hourly service",
      hourly_rate_pesos: 650,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const path = `/v1${quotationPath(b.id)}`;
  const headers = { Cookie: adminCookie, "Content-Type": "application/json" };
  await read(await edge.request(`${path}/prepare`), 401);
  const { bookingRequest } = await read(
    await edge.request(`/v1${addOnsPath(b.id)}`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        expectedBookingUpdatedAt: b.updatedAt,
        serviceId: service.id,
        pricing: hourlyPricing,
        totalHours: 2,
      }),
    }),
    200,
  );
  assert.equal(bookingRequest.requestedServices[0].origin, "admin");
  await db
    .insertInto("event_services")
    .values({
      organizer_id: bookingRequest.organizerId,
      booking_request_id: b.id,
      event_day_id: bookingRequest.eventDays[0].id,
      service_id: service.id,
      service_name: "Edge booking offer service",
      requested_hours: 2,
      added_by: "organizer",
    })
    .execute();

  const { preparation } = await read(
    await edge.request(`${path}/prepare`, { headers: { Cookie: adminCookie } }),
    200,
  );
  const input = sendInput(preparation, [manual("add", 500)]);
  const { quotation } = await read(
    await edge.request(`${path}/send`, {
      method: "POST",
      headers,
      body: JSON.stringify(input),
    }),
    200,
  );
  assert.equal(quotation.totalAmountMinor, 230500);
  assert.ok(
    quotation.items.some(
      (item: { type: string; catalogItemId: string }) =>
        item.type === "service" && item.catalogItemId === service.id,
    ),
  );
  const { messages, quotations, services } = await matrixSnapshot(b.id);
  assert.equal(quotations.length, 1);
  assert.equal(messages[0].quotation_id, quotation.id);
  assert.equal(services.length, 2);

  const offer = services.find(
    (row: { event_day_id: string | null }) => row.event_day_id === null,
  );

  assert.ok(offer);
  assert.equal(offer.added_by, "organizer");
  assert.equal(offer.requested_hours, null);
  assert.deepEqual(offer.offer, { ...hourlyPricing, totalHours: 2 });
  const removed = await read(
    await call(`${addOnsPath(b.id)}/${offer.id}`, "DELETE", {
      expectedBookingUpdatedAt: bookingRequest.updatedAt,
    }),
    200,
  );
  assert.deepEqual(removed.bookingRequest.requestedServices, []);
  const after = await matrixSnapshot(b.id);
  assert.deepEqual(
    after.services,
    services.filter((row: { event_day_id: string | null }) => row.event_day_id),
  );
  assert.deepEqual(after.quotations, quotations);
});

test("closed inquiries and another booking cannot be changed through an add-on action", async () => {
  const first = await quotationAddonsFixture();
  const second = await quotationAddonsFixture();
  const addonId = first.b.requestedServices[0].id;
  const firstPath = `${addOnsPath(first.b.id)}/${addonId}`;
  const secondPath = `${addOnsPath(second.b.id)}/${addonId}`;
  const revision = { expectedBookingUpdatedAt: first.b.updatedAt };
  await read(
    await call(secondPath, "DELETE", {
      expectedBookingUpdatedAt: second.b.updatedAt,
    }),
    404,
  );

  for (const status of ["declined", "cancelled"]) {
    await pool.query("UPDATE booking_requests SET status = $1 WHERE id = $2", [
      status,
      first.b.id,
    ]);
    const before = await matrixSnapshot(first.b.id);
    await read(
      await call(firstPath, "PATCH", {
        ...revision,
        pricing: hourlyPricing,
        totalHours: 3,
      }),
      409,
    );
    await read(await call(firstPath, "DELETE", revision), 409);
    assert.deepEqual(await matrixSnapshot(first.b.id), before);
  }
});
