import {
  reviseServiceFixture,
  insertServiceFixture,
  insertVenueFixture,
  insertDayPackageFixture,
  insertDayVenueFixture,
  revisePackageFixture,
} from "./helpers/catalog-versions.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { Client, Pool } from "pg";
import { inquiryWorkflowSchema } from "@event-management/contracts/inquiry-workflow";
import { MAX_CATALOG_SEARCH_LENGTH } from "@event-management/contracts/limits/catalog";
import { hashSessionToken } from "../src/utils/session.js";
import { localR2Fetch, r2Fixture } from "./helpers/r2-fixture.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import {
  provisionTestOrganizer,
  testOrganizerId,
  testOrganizerOptions,
} from "./helpers/test-organizer.js";
import { activateOrganizerSubscription } from "./helpers/activate-organizer-subscription.js";

const database = `em_packages_test_${randomUUID().replaceAll("-", "")}`;

let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let admin: Pool;
let pool: Pool;
let adminCookie: string;
let otherCustomerCookie: string;
let customerCookie: string;
let storageServer: Server;
const originalFetch = globalThis.fetch;
let failStorageDeletes = false;
let failStorageWrites = false;
let missingStorageGetWithCode = false;

let beforeStorageGet:
  { path: string; callback: () => Promise<void> } | undefined;

const storedImages = new Map<string, { bytes: Buffer; contentType: string }>();

before(async () => {
  // Catalog regressions must not schedule requests to a live AI provider.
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
    .filter((e) => e.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    await pool.query(
      await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
    );
  }

  await provisionTestOrganizer(pool);
  await activateOrganizerSubscription(pool, testOrganizerId);

  storageServer = createServer(async (req, res) => {
    const path = req.url!.split("?")[0]!;

    if (req.method === "PUT") {
      const chunks: Buffer[] = [];

      for await (const chunk of req) chunks.push(Buffer.from(chunk));

      if (failStorageWrites) {
        res.statusCode = 503;
        res.end();

        return;
      }

      if (storedImages.has(path) && req.headers["if-none-match"] === "*") {
        res.statusCode = 412;
        res.end();

        return;
      }

      storedImages.set(path, {
        bytes: Buffer.concat(chunks),
        contentType: String(req.headers["content-type"]),
      });
      res.end();
    } else if (req.method === "DELETE") {
      if (failStorageDeletes) {
        res.statusCode = 403;
        res.end();
      } else {
        storedImages.delete(path);

        res.statusCode = 204;
        res.end();
      }
    } else {
      if (beforeStorageGet?.path === path) {
        const callback = beforeStorageGet.callback;
        beforeStorageGet = undefined;
        await callback();
      }

      const image = storedImages.get(path);

      if (!image) {
        if (missingStorageGetWithCode) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "application/xml");
          res.end("<Error><Code>NoSuchKey</Code></Error>");
        } else {
          res.statusCode = 404;
          res.end();
        }
      } else {
        res.setHeader("Content-Type", image.contentType);
        const range = req.headers.range?.match(/^bytes=(\d+)-(\d+)$/);

        if (range) {
          const start = Number(range[1]),
            end = Number(range[2]);
          res.statusCode = 206;
          res.setHeader(
            "Content-Range",
            `bytes ${start}-${end}/${image.bytes.length}`,
          );
          res.setHeader("Content-Length", end - start + 1);
          res.end(image.bytes.subarray(start, end + 1));
        } else {
          res.setHeader("Content-Length", image.bytes.length);
          res.end(image.bytes);
        }
      }
    }
  });
  await new Promise<void>((resolve) =>
    storageServer.listen(0, "127.0.0.1", resolve),
  );
  const address = storageServer.address();
  assert.ok(address && typeof address !== "string");
  setTestConfig({ ...r2Fixture, GEOAPIFY_API_KEY: undefined });
  globalThis.fetch = localR2Fetch(`http://127.0.0.1:${address.port}`);
  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));
  async function session(role: "admin" | "customer") {
    const token = randomUUID();
    const user = await db
      .insertInto("users")
      .values({
        email: `${role}-${randomUUID()}@example.test`,
        password_hash: "unused",
        role,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    if (role === "admin")
      await db
        .insertInto("organizer_memberships")
        .values({
          organizer_id: testOrganizerId,
          user_id: user.id,
          role: "admin",
        })
        .execute();

    await db
      .insertInto("sessions")
      .values({
        user_id: user.id,
        token_hash: hashSessionToken(token),
        expires_at: new Date(Date.now() + 3600000),
      })
      .execute();

    return `em_session=${token}`;
  }
  adminCookie = await session("admin");
  otherCustomerCookie = await session("customer");
  customerCookie = await session("customer");
});
after(async () => {
  globalThis.fetch = originalFetch;

  if (storageServer)
    await new Promise<void>((resolve, reject) =>
      storageServer.close((err) => (err ? reject(err) : resolve())),
    );

  await db?.destroy();
  await pool?.end();

  if (admin) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const active = await admin.query(
        "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = $1",
        [database],
      );

      if (active.rows[0].count === 0) break;

      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});

function call(
  path: string,
  method = "GET",
  body?: unknown,
  cookie?: string,
  origin?: string,
) {
  return app.request(`/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function saveDaySelections(
  booking: { id: string; organizerId: string },
  eventDayId: string,
  changes: {
    endsAt?: string;
    packageId?: string | null;
    services?: { serviceId: string; requestedHours?: number; notes?: string }[];
  },
) {
  const path = `/v1/organizer-operations/inquiries/${booking.id}/workflow`;
  const headers = {
    Cookie: adminCookie,
    "X-Organizer-Id": booking.organizerId,
  };
  const state = await read(await app.request(path, { headers }), 200);

  const day = state.days.find(
    (entry: { id: string }) => entry.id === eventDayId,
  );

  assert.ok(day);

  const response = await app.request(path, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId: randomUUID(),
      expectedRevision: state.revision,
      expectedBookingRevision: state.bookingRevision,
      action: {
        kind: "save_day",
        eventDayId,
        day: {
          date: day.date,
          startsAt: day.startsAt,
          endsAt: day.endsAt,
          guestCount: day.guestCount,
          venueId: day.venueId,
          packageId: day.packageId,
          setup: day.setup,
          notes: day.notes,
          services: day.services.map(
            ({
              serviceId,
              requestedHours,
              notes,
            }: {
              serviceId: string;
              requestedHours: number | null;
              notes: string | null;
            }) => ({
              serviceId,
              ...(requestedHours !== null && { requestedHours }),
              ...(notes !== null && { notes }),
            }),
          ),
          ...changes,
        },
      },
    }),
  });

  return read(response, 200);
}

async function sendDayQuotation(
  bookingId: string,
  eventDayId: string,
  packageFeeMinor?: number,
) {
  const organizerId = (
    await pool.query(
      "select organizer_id from booking_requests where id = $1",
      [bookingId],
    )
  ).rows[0].organizer_id as string;
  const base = `/v1/organizer-operations/inquiries/${bookingId}/quotations`;
  const headers = {
    Cookie: adminCookie,
    "X-Organizer-Id": organizerId,
    "Content-Type": "application/json",
  };

  const prepareDay = async (dayId: string) => {
    const { preparation } = await read(
      await app.request(`${base}/prepare?eventDayId=${dayId}`, { headers }),
      200,
    );

    return preparation;
  };

  const workflowPath = `/v1/organizer-operations/inquiries/${bookingId}/workflow`;
  let workflow = inquiryWorkflowSchema.parse(
    await read(await app.request(workflowPath, { headers }), 200),
  );

  for (const decision of workflow.dayDecisions) {
    if (decision.confirmedAt) continue;

    workflow = inquiryWorkflowSchema.parse(
      await read(
        await app.request(workflowPath, {
          method: "POST",
          headers,
          body: JSON.stringify({
            requestId: randomUUID(),
            expectedRevision: workflow.revision,
            expectedBookingRevision: workflow.bookingRevision,
            action: { kind: "confirm_day", eventDayId: decision.eventDayId },
          }),
        }),
        200,
      ),
    );
  }

  const activeDays = workflow.days
    .filter(({ status }) => status === "requested" || status === "scheduled")
    .map(({ id }) => id);

  for (const dayId of activeDays) {
    const preparation = await prepareDay(dayId);

    const items: any[] = preparation.items.map(
      (entry: { item: any }) => entry.item,
    );

    if (dayId === eventDayId && packageFeeMinor !== undefined) {
      const packageItem = items.find((item: any) => item.type === "package") as
        { fixedPriceMinor: number } | undefined;

      assert.ok(packageItem);
      assert.ok(packageItem.fixedPriceMinor > packageFeeMinor);
      items.push({
        id: randomUUID(),
        type: "discount",
        packageId: null,
        venueId: null,
        serviceId: null,
        name: "Package price adjustment",
        description: null,
        fixedPriceMinor: packageItem.fixedPriceMinor - packageFeeMinor,
        totalHours: null,
        sortOrder: items.length,
      });
    }

    await read(
      await app.request(`${base}/draft`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          eventDayId: dayId,
          expectedScopeRevision: preparation.expectedScopeRevision,
          expectedPricingRevision: preparation.expectedPricingRevision,
          expectedDayUpdatedAt: preparation.expectedDayUpdatedAt,
          currentOffer: preparation.currentOffer,
          expectedDraftRevision: preparation.draft?.revision ?? null,
          revisionReason: preparation.currentOffer ? "Quotation update" : null,
          items,
          reviewed: true,
        }),
      }),
      200,
    );
  }

  const days = [];

  for (const dayId of activeDays) {
    const preparation = await prepareDay(dayId);
    assert.ok(preparation.draft);
    const comparison = await read(
      await app.request(`${base}/comparison?eventDayId=${dayId}`, { headers }),
      200,
    );

    days.push({
      eventDayId: dayId,
      expectedDraftRevision: preparation.draft.revision,
      expectedPendingReviewIds: (comparison?.reviews ?? [])
        .filter((review: { status: string }) => review.status === "pending")
        .map((review: { id: string }) => review.id),
    });
  }

  const { quotation } = await read(
    await app.request(`${base}/send`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        requestId: randomUUID(),
        days,
        expiryDays: null,
        downPayment: null,
      }),
    }),
    200,
  );

  const dayQuote = quotation.days.find(
    (day: { eventDayId: string }) => day.eventDayId === eventDayId,
  );

  assert.ok(dayQuote);

  return {
    ...quotation,
    items: dayQuote.items,
    totalAmountMinor: dayQuote.totalAmountMinor,
  };
}

const data = {
  name: "Celebration",
  description: "An elegant celebration with thoughtful details.",
  maxGuests: 100,
  price: { kind: "fixed", currency: "PHP", amountMinor: 12000000 },
};

async function read(response: Response, status: number): Promise<any> {
  assert.equal(response.status, status, await response.clone().text());

  return response.status === 204 ? null : response.json();
}

const servicePricing = { pricingMode: "base_excess", basePriceMinor: 50000 };

const followsService = {
  useStandaloneConfig: true,
  pricingMode: null,
  rateUnit: null,
  basePriceMinor: null,
  includedPax: null,
  includedMinutes: null,
  allowExtraGuests: false,
  extraPaxRateMinor: null,
  allowExtraHours: false,
  extraHourRateMinor: null,
  sortOrder: 0,
};

/** A package's own settings. `base_excess` unless overridden. */
const ownSettings = {
  ...followsService,
  useStandaloneConfig: false,
  pricingMode: "base_excess",
  basePriceMinor: 0,
};

type Pinnable = { id: string; serviceVersionId: string };

const packageService = (service: Pinnable) => ({
  serviceId: service.id,
  serviceVersionId: service.serviceVersionId,
  ...followsService,
});

async function createService(content: object) {
  return read(
    await call(
      "/admin/services",
      "POST",
      { ...servicePricing, ...content },
      adminCookie,
    ),
    201,
  );
}

test("package and service saves can run concurrently without deadlocking", async () => {
  const input = {
    name: `Concurrent service ${randomUUID()}`,
    description: "Coverage",
    pricingMode: "base_excess",
    basePriceMinor: 50000,
    includedPax: 30,
    extraPaxRateMinor: 5000,
  };
  const service = await createService(input);
  const terms = {
    ...packageService(service),
    ...ownSettings,
    includedPax: 50,
    allowExtraGuests: true,
    extraPaxRateMinor: 5000,
  };
  const pkg = await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        name: `Concurrent package ${randomUUID()}`,
        services: [terms],
      },
      adminCookie,
    ),
    201,
  );
  const [packageSave, serviceSave] = await Promise.all([
    call(
      `/admin/packages/${pkg.id}`,
      "PATCH",
      {
        ...data,
        name: pkg.name,
        expectedUpdatedAt: pkg.updatedAt,
        services: [terms],
      },
      adminCookie,
    ),
    call(
      `/admin/services/${service.id}`,
      "PATCH",
      {
        ...input,
        extraPaxRateMinor: 6000,
        expectedUpdatedAt: service.updatedAt,
      },
      adminCookie,
    ),
  ]);
  await read(packageSave, 200);
  await read(serviceSave, 200);
});

test("A7: a service can become Rate only while packages follow it", async () => {
  const input = {
    name: `Mode service ${randomUUID()}`,
    description: "Coverage",
    pricingMode: "base_excess",
    basePriceMinor: 50000,
    includedPax: 30,
    extraPaxRateMinor: 5000,
  };
  const service = await createService(input);
  const pkg = await createPackage([packageService(service)]);
  const change = {
    ...input,
    pricingMode: "rate",
    rateUnit: "pax",
    expectedUpdatedAt: service.updatedAt,
  };
  const alert = await patchService(service.id, change, 409);
  assert.deepEqual(alert.packages, [{ id: pkg.id, name: pkg.name }]);
  const saved = await patchService(
    service.id,
    { ...change, confirmedPackageIds: [pkg.id] },
    200,
  );
  assert.equal(saved.pricingMode, "rate");
  const kept = await adminPackage(pkg.id);
  assert.equal(kept.services[0].versionNumber, 1);
  assert.equal(kept.services[0].standalone.pricingMode, "base_excess");

  // A6e: moving to the "Rate only" version needs own settings first.
  const latest = {
    ...packageService(service),
    serviceVersionId: saved.serviceVersionId,
  };
  const refused = await patchPackage(kept, [latest], 400);
  assert.ok(refused.fieldErrors[`services.${service.id}.useStandaloneConfig`]);
  const own = await patchPackage(
    kept,
    [
      {
        ...latest,
        ...ownSettings,
        extraPaxRateMinor: 50000,
        includedPax: 30,
        allowExtraGuests: true,
      },
    ],
    200,
  );
  assert.equal(own.services[0].versionNumber, 2);
});

test("AC-04: changing a service rate preserves package-specific terms", async () => {
  const serviceInput = {
    name: `Rate refresh ${randomUUID()}`,
    description: "Coverage",
    pricingMode: "base_excess",
    basePriceMinor: 50000,
    includedPax: 30,
    extraPaxRateMinor: 5000,
  };
  const service = await createService(serviceInput);
  const row = {
    ...packageService(service),
    ...ownSettings,
    includedPax: 50,
    allowExtraGuests: true,
    extraPaxRateMinor: 5000,
  };

  const create = async (name: string, services: object[]) =>
    read(
      await call(
        "/admin/packages",
        "POST",
        { ...data, name, services },
        adminCookie,
      ),
      201,
    );

  const first = await create(`Refresh one ${randomUUID()}`, [row]);
  const second = await create(`Refresh two ${randomUUID()}`, [
    { ...row, extraPaxRateMinor: 6000 },
  ]);
  const unrelated = await create(`Refresh unrelated ${randomUUID()}`, []);
  const ids = [first.id, second.id, unrelated.id];
  await read(
    await call(
      `/admin/services/${service.id}`,
      "PATCH",
      {
        ...serviceInput,
        extraPaxRateMinor: 7000,
        expectedUpdatedAt: service.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  const rows = await pool.query(
    "select package_id, extra_pax_rate_minor from package_version_services where package_id = any($1::uuid[]) order by package_id",
    [ids],
  );
  assert.deepEqual(
    rows.rows
      .map((row) =>
        row.extra_pax_rate_minor === null
          ? null
          : Number(row.extra_pax_rate_minor),
      )
      .sort((a, b) => (a ?? -1) - (b ?? -1)),
    [5000, 6000],
  );
});

test("AC-02 AC-08 AC-15: package service terms persist separately and validate included guests", async () => {
  const service = await createService({
    name: `Rate terms ${randomUUID()}`,
    description: "Coverage",
    pricingMode: "rate",
    rateUnit: "pax",
    basePriceMinor: 30000,
  });
  const terms = {
    ...packageService(service),
    ...ownSettings,
    extraPaxRateMinor: 30000,
    includedPax: 50,
    allowExtraGuests: true,
  };

  const create = async (row: typeof terms) =>
    read(
      await call(
        "/admin/packages",
        "POST",
        { ...data, name: `Terms ${randomUUID()}`, services: [row] },
        adminCookie,
      ),
      201,
    );

  const first = await create(terms);
  const second = await create({
    ...terms,
    includedPax: 70,
    extraPaxRateMinor: 6000,
  });

  for (const [pkg, included, rate] of [
    [first, 50, 30000],
    [second, 70, 6000],
  ] as const) {
    const reopened = await read(await call(`/packages/${pkg.id}`), 200);
    assert.equal(reopened.services[0].includedPax, included);
    assert.equal(reopened.services[0].basePriceMinor, 0);
    assert.equal(reopened.services[0].extraPaxRateMinor, rate);
  }

  const rejected = await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        name: `Invalid terms ${randomUUID()}`,
        services: [{ ...terms, includedPax: null }],
      },
      adminCookie,
    ),
    400,
  );
  assert.ok(rejected.fieldErrors[`services.${service.id}.includedPax`]);

  // A "Rate only" service cannot be followed, and its package terms must use base plus excess.
  for (const [row, field] of [
    [packageService(service), "useStandaloneConfig"],
    [{ ...terms, pricingMode: "rate", rateUnit: "pax" }, "pricingMode"],
    [{ ...terms, basePriceMinor: 6000 }, "basePriceMinor"],
  ] as const) {
    const invalid = await read(
      await call(
        "/admin/packages",
        "POST",
        { ...data, name: `Rate ${randomUUID()}`, services: [row] },
        adminCookie,
      ),
      400,
    );
    assert.ok(invalid.fieldErrors[`services.${service.id}.${field}`]);
  }

  // The service sets no maximum for a package's included guests.
  const large = await create({ ...terms, includedPax: 101 });
  assert.equal(large.services[0].includedPax, 101);
});

test("AC-03 AC-09: service edits never change or block package terms", async () => {
  const input = {
    name: `Limit ${randomUUID()}`,
    description: "Coverage",
    pricingMode: "base_excess",
    basePriceMinor: 50000,
    includedPax: 30,
    includedMinutes: null,
    extraPaxRateMinor: 1000,
    extraHourRateMinor: null,
  };
  const service = await createService(input);
  const terms = {
    ...packageService(service),
    ...ownSettings,
    includedPax: 50,
    allowExtraGuests: true,
    extraPaxRateMinor: 1000,
  };
  const pkg = await read(
    await call(
      "/admin/packages",
      "POST",
      { ...data, name: `Limit package ${randomUUID()}`, services: [terms] },
      adminCookie,
    ),
    201,
  );
  const edited = await read(
    await call(
      `/admin/services/${service.id}`,
      "PATCH",
      { ...input, includedPax: 20, expectedUpdatedAt: service.updatedAt },
      adminCookie,
    ),
    200,
  );
  const reopened = await read(await call(`/packages/${pkg.id}`), 200);
  assert.equal(reopened.services[0].includedPax, 50);
  await read(
    await call(
      `/admin/services/${service.id}`,
      "PATCH",
      { ...input, pricingMode: "fixed", expectedUpdatedAt: edited.updatedAt },
      adminCookie,
    ),
    200,
  );
  const kept = await read(await call(`/packages/${pkg.id}`), 200);
  assert.equal(kept.services[0].pricingMode, "base_excess");
  assert.equal(kept.services[0].extraPaxRateMinor, 1000);
});

test("package terms-only update persists changed terms", async () => {
  const service = await createService({
    name: `Knowledge ${randomUUID()}`,
    description: "Coverage",
    pricingMode: "rate",
    rateUnit: "pax",
    basePriceMinor: 30000,
  });
  const row = {
    ...packageService(service),
    ...ownSettings,
    extraPaxRateMinor: 30000,
    includedPax: 50,
    allowExtraGuests: true,
  };
  const pkg = await read(
    await call(
      "/admin/packages",
      "POST",
      { ...data, name: `Knowledge package ${randomUUID()}`, services: [row] },
      adminCookie,
    ),
    201,
  );
  await read(
    await call(
      `/admin/packages/${pkg.id}`,
      "PATCH",
      {
        ...data,
        name: pkg.name,
        expectedUpdatedAt: pkg.updatedAt,
        services: [{ ...row, includedPax: 60 }],
      },
      adminCookie,
    ),
    200,
  );
  const saved = await read(await call(`/packages/${pkg.id}`), 200);
  assert.equal(saved.services[0].includedPax, 60);
});

test("services save directly, validate complete content, and enforce permissions", async () => {
  const content = {
    name: "Photo",
    description: "Coverage",
    ...servicePricing,
  };
  await read(await call("/admin/services", "POST", content), 401);

  for (const cookie of [customerCookie, otherCustomerCookie])
    await read(await call("/admin/services", "POST", content, cookie), 403);

  for (const invalid of [
    { basePriceMinor: -1 },
    { basePriceMinor: 1.5 },
    { basePriceMinor: Number.MAX_SAFE_INTEGER + 1 },
    { basePriceMinor: undefined },
    { pricingMode: "rate" },
    { pricingMode: "hourly" },
  ])
    await read(
      await call(
        "/admin/services",
        "POST",
        { ...content, ...invalid },
        adminCookie,
      ),
      400,
    );

  const created = await createService(content);
  assert.equal(created.name, content.name);
  assert.equal(created.basePriceMinor, 50000);
  assert.equal("imageId" in created, false);
  assert.equal(created.imageUrl, null);
  assert.ok(created.publishedAt);

  for (const key of ["draft", "published", "versions", "version", "state"])
    assert.equal(key in created, false);

  assert.equal(
    (await read(await call(`/services/${created.id}`), 200)).name,
    content.name,
  );

  for (const field of [
    { imageUrl: "https://example.test/image.jpg" },
    { imageId: randomUUID() },
  ]) {
    await read(
      await call(
        "/admin/services",
        "POST",
        { ...content, ...field },
        adminCookie,
      ),
      400,
    );
    await read(
      await call(
        `/admin/services/${created.id}`,
        "PATCH",
        { ...content, ...field, expectedUpdatedAt: created.updatedAt },
        adminCookie,
      ),
      400,
    );
  }

  const edited = await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      { ...content, name: "Changed", expectedUpdatedAt: created.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.equal(
    (await read(await call(`/services/${created.id}`), 200)).name,
    "Changed",
  );
  await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      { ...content, expectedUpdatedAt: created.updatedAt },
      adminCookie,
    ),
    409,
  );
  await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      { ...content, removeImage: true, expectedUpdatedAt: edited.updatedAt },
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      `/admin/services/${created.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    200,
  );
  await read(await call(`/services/${created.id}`), 404);
  await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      { ...content, expectedUpdatedAt: edited.updatedAt },
      adminCookie,
    ),
    409,
  );
  await read(
    await call(
      `/admin/services/${created.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
  await read(
    await call(`/admin/services/${created.id}`, "GET", undefined, adminCookie),
    404,
  );

  for (const route of ["draft", "publish"])
    assert.equal(
      (
        await call(
          `/admin/services/${created.id}/${route}`,
          route === "draft" ? "PATCH" : "POST",
          {},
          adminCookie,
        )
      ).status,
      404,
    );

  const spec: any = await (await app.request("/openapi.json")).json();
  assert.ok(spec.paths["/v1/admin/services/{id}"].patch);
  assert.equal(spec.paths["/v1/admin/services/{id}/draft"], undefined);
  assert.equal(spec.paths["/v1/admin/services/{id}/publish"], undefined);
});

test("strict inputs reject removed canvas and whole-peso pricing fields", async () => {
  const service = await createService({
    name: `Strict service ${randomUUID()}`,
    description: "Coverage",
  });
  const serviceContent = {
    name: service.name,
    description: service.description,
    ...servicePricing,
  };

  for (const removed of [
    { sections: [] },
    { hourlyRatePesos: 500 },
    { fixedPricePesos: 2000 },
    { includedHours: 2 },
  ]) {
    const [field] = Object.keys(removed) as [string];

    for (const response of [
      await call(
        "/admin/services",
        "POST",
        { ...serviceContent, ...removed, name: `Rejected ${randomUUID()}` },
        adminCookie,
      ),
      await call(
        `/admin/services/${service.id}`,
        "PATCH",
        {
          ...serviceContent,
          ...removed,
          expectedUpdatedAt: service.updatedAt,
        },
        adminCookie,
      ),
    ])
      assert.match((await read(response, 400)).error, new RegExp(field));
  }

  const venue = {
    name: `Strict venue ${randomUUID()}`,
    description: "Venue",
    location: null,
    maxGuests: null,
    published: false,
  };

  for (const [path, body] of [
    ["/admin/packages", data],
    ["/admin/venues", venue],
  ] as const)
    assert.match(
      (
        await read(
          await call(path, "POST", { ...body, sections: [] }, adminCookie),
          400,
        )
      ).error,
      /sections/,
    );

  await read(
    await call(
      `/admin/services/${service.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
});

test("service gallery uploads replace removed media and clean it up", async () => {
  const upload = async () =>
    read(
      await uploadCatalogMedia(
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]),
        "image/png",
      ),
      201,
    );

  const oldPhoto = await upload();
  const content = {
    name: "Uploaded service",
    description: "Description",
    ...servicePricing,
  };
  const created = await createService({
    ...content,
    galleryMediaIds: [oldPhoto.id],
  });
  const newPhoto = await upload();
  const changed = { ...content, galleryMediaIds: [newPhoto.id] };
  const edited = await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      { ...changed, expectedUpdatedAt: created.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.equal(
    (await read(await call(`/services/${created.id}`), 200)).imageUrl,
    null,
  );
  assert.equal((await app.request(oldPhoto.url)).status, 404);
  await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      { ...changed, expectedUpdatedAt: created.updatedAt },
      adminCookie,
    ),
    409,
  );
  assert.equal((await app.request(newPhoto.url)).status, 200);
  // An edit that omits the gallery keeps it.
  const kept = await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      { ...content, expectedUpdatedAt: edited.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(kept.gallery, edited.gallery);
  await read(
    await call(
      `/admin/services/${created.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
  assert.equal((await app.request(newPhoto.url)).status, 404);

  for (const [path, method] of [
    ["/admin/service-uploads", "POST"],
    [`/admin/service-uploads/${created.id}`, "PATCH"],
    [`/service-images/${randomUUID()}`, "GET"],
  ]) {
    assert.equal(
      (
        await app.request(`/v1${path}`, {
          method,
          headers: { Cookie: adminCookie },
        })
      ).status,
      404,
    );
  }

  const spec: any = await (await app.request("/openapi.json")).json();

  for (const path of [
    "/v1/admin/service-uploads",
    "/v1/admin/service-uploads/{id}",
    "/v1/service-images/{id}",
  ])
    assert.equal(spec.paths[path], undefined);

  const input =
    spec.paths["/v1/admin/services"].post.requestBody.content[
      "application/json"
    ].schema;
  const output =
    spec.paths["/v1/admin/services"].post.responses["201"].content[
      "application/json"
    ].schema;
  assert.equal("imageId" in input.properties, false);
  assert.equal("imageId" in output.properties, false);
});

test("package saves publish atomically and protect concurrent edits", async () => {
  await read(await call("/admin/packages"), 401);

  for (const cookie of [customerCookie, otherCustomerCookie])
    await read(await call("/admin/packages", "POST", data, cookie), 403);

  for (const patch of [
    { name: "" },
    { price: null },
    { price: { ...data.price, amountMinor: 101 } },
    { maxGuests: 0 },
    { eventTypes: ["Birthday"] },
    { guestMax: 100 },
  ])
    await read(
      await call("/admin/packages", "POST", { ...data, ...patch }, adminCookie),
      400,
    );

  const created = await read(
    await call("/admin/packages", "POST", data, adminCookie),
    201,
  );
  assert.equal(created.name, data.name);
  assert.equal(created.description, data.description);
  assert.equal(created.imageUrl, null);

  for (const key of [
    "draft",
    "published",
    "versions",
    "versionId",
    "eventTypes",
    "guestMax",
  ])
    assert.equal(key in created, false);

  const detail = await read(await call(`/packages/${created.id}`), 200);
  assert.deepEqual(detail.services, []);

  const edits = await Promise.all(
    ["First edit", "Second edit"].map((name) =>
      call(
        `/admin/packages/${created.id}`,
        "PATCH",
        { ...data, name, expectedUpdatedAt: created.updatedAt },
        adminCookie,
      ),
    ),
  );

  assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
  const current = await read(
    await call(`/admin/packages/${created.id}`, "GET", undefined, adminCookie),
    200,
  );
  await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      {
        ...data,
        name: "Must roll back",
        galleryMediaIds: [randomUUID()],
        expectedUpdatedAt: current.updatedAt,
      },
      adminCookie,
    ),
    400,
  );
  assert.equal(
    (await read(await call(`/packages/${created.id}`), 200)).name,
    current.name,
  );
  assert.deepEqual(
    (
      await pool.query("SELECT gallery_media_ids FROM packages WHERE id=$1", [
        created.id,
      ])
    ).rows[0].gallery_media_ids,
    [],
  );
  assert.equal(
    (
      await call(
        `/admin/packages/${created.id}/draft`,
        "PATCH",
        data,
        adminCookie,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await call(
        `/admin/packages/${created.id}/publish`,
        "POST",
        {},
        adminCookie,
      )
    ).status,
    404,
  );
  assert.equal((await call(`/services/${randomUUID()}/packages`)).status, 404);
  const archived = await read(
    await call(
      `/admin/packages/${created.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.ok(archived.archivedAt);
  await read(await call(`/packages/${created.id}`), 404);
  await read(
    await call(
      `/admin/packages/${created.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
  assert.equal(
    (
      await pool.query(
        "SELECT count(*) FROM packages WHERE id=$1 AND deleted_at IS NULL",
        [created.id],
      )
    ).rows[0].count,
    "0",
  );
});

test("package descriptions are stored, preserved and limited", async () => {
  const created = await read(
    await call(
      "/admin/packages",
      "POST",
      { ...data, description: "  A description for the card.  " },
      adminCookie,
    ),
    201,
  );
  assert.equal(created.description, "A description for the card.");
  assert.equal(
    (
      await pool.query(
        "SELECT v.description FROM packages p JOIN package_versions v ON v.id = p.current_version_id WHERE p.id=$1",
        [created.id],
      )
    ).rows[0].description,
    created.description,
  );
  const { description: omitted, ...withoutDescription } = data;
  const edited = await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      { ...withoutDescription, expectedUpdatedAt: created.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.equal(edited.description, created.description);
  assert.equal(
    (await read(await call(`/packages/${created.id}`), 200)).description,
    created.description,
  );
  assert.equal(
    (await read(await call("/packages"), 200)).packages.find(
      (item: any) => item.id === created.id,
    ).description,
    created.description,
  );
  const limit = "x".repeat(4000);
  const boundary = await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      { ...data, description: limit, expectedUpdatedAt: edited.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.equal(boundary.description, limit);
  await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      {
        ...data,
        description: limit + "x",
        expectedUpdatedAt: boundary.updatedAt,
      },
      adminCookie,
    ),
    400,
  );
  const cleared = await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      { ...data, description: "", expectedUpdatedAt: boundary.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.equal(cleared.description, "");
  assert.equal(
    (await read(await call(`/packages/${created.id}`), 200)).description,
    "",
  );
  await read(
    await call(
      "/admin/packages",
      "POST",
      { ...data, description: limit + "x" },
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      "/admin/packages",
      "POST",
      { ...data, description: null },
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      `/admin/packages/${created.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
});

test("catalog rejects external media and paginates direct packages", async () => {
  await assert.rejects(
    pool.query(
      "INSERT INTO media_assets(kind,source,url) VALUES('image','external','https://example.test/photo.jpg')",
    ),
    { code: "22P02" },
  );
  const countBefore = (await read(await call("/packages?limit=50"), 200))
    .packages.length;

  for (let i = 0; i < 17; i++)
    await read(
      await call(
        "/admin/packages",
        "POST",
        { ...data, name: `Paged ${i}` },
        adminCookie,
      ),
      201,
    );

  const first = await read(await call("/packages?limit=15"), 200);
  assert.equal(first.packages.length, 15);
  assert.ok(first.nextCursor);
  const second = await read(
    await call(
      `/packages?limit=15&cursor=${encodeURIComponent(first.nextCursor)}`,
    ),
    200,
  );
  assert.equal(second.packages.length, countBefore + 2);
  assert.equal(second.nextCursor, null);

  const ids = [...first.packages, ...second.packages].map((p) => p.id);

  assert.equal(new Set(ids).size, ids.length);
  await read(await call("/packages?limit=51"), 400);
  await read(await call("/packages?cursor=invalid"), 400);
});

test("service pages preserve microsecond boundaries and filter scope", async () => {
  const created = [];

  for (let i = 0; i < 3; i++)
    created.push(
      await createService({
        name: `Cursor service ${i}`,
        description: "Pagination proof",
      }),
    );

  for (let i = 0; i < created.length; i++)
    await reviseServiceFixture(db, created[i].id, {
      created_at: `2026-01-01T00:00:00.00000${i + 1}Z`,
      published_at: `2026-01-01T00:00:00.00000${i + 1}Z`,
    });

  const first = await read(
    await call(
      "/admin/services?limit=1&archived=active&search=Cursor%20service",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(first.counts.filtered, 3);
  assert.ok(first.nextCursor);
  const forged = JSON.parse(
    Buffer.from(first.nextCursor, "base64url").toString("utf8"),
  );
  forged.position.sort = "0000-01-01T00:00:00.000001Z";
  const forgedCursor = Buffer.from(JSON.stringify(forged)).toString(
    "base64url",
  );
  await read(
    await call(
      `/admin/services?limit=1&archived=active&search=Cursor%20service&cursor=${forgedCursor}`,
      "GET",
      undefined,
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      `/admin/services/${first.services[0].id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
  const second = await read(
    await call(
      `/admin/services?limit=1&archived=active&search=Cursor%20service&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(second.services.length, 1);
  assert.notEqual(second.services[0].id, first.services[0].id);
  const third = await read(
    await call(
      `/admin/services?limit=1&archived=active&search=Cursor%20service&cursor=${encodeURIComponent(second.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(third.services.length, 1);
  assert.notEqual(third.services[0].id, second.services[0].id);
  assert.equal(third.nextCursor, null);
  await read(
    await call(
      `/admin/services?limit=1&archived=active&search=other&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    400,
  );

  for (const service of [second.services[0], third.services[0]])
    await read(
      await call(
        `/admin/services/${service.id}`,
        "DELETE",
        undefined,
        adminCookie,
      ),
      204,
    );
});

test("public package and service filters apply before pagination", async () => {
  const packages = [];

  for (const [index, price, guests] of [
    [0, 765000, 100],
    [1, 765000, 150],
    [2, 765001, 200],
    [3, 765002, 50],
    [4, 765002, 50],
  ]) {
    packages.push(
      await read(
        await call(
          "/admin/packages",
          "POST",
          {
            ...data,
            name: `Filter package ${index}`,
            maxGuests: guests,
            addons:
              index === 3
                ? [
                    {
                      id: "extra-guest",
                      label: "Extra guest",
                      unit: "guest",
                      priceMinor: 10000,
                    },
                  ]
                : [],
            price: { ...data.price, amountMinor: price * 100 },
          },
          adminCookie,
        ),
        201,
      ),
    );
  }

  const first = await read(
    await call(
      "/packages?limit=1&minPricePesos=765000&maxPricePesos=765000&guests=100",
    ),
    200,
  );
  assert.equal(first.packages.length, 1);
  assert.ok(first.nextCursor);
  const next = await read(
    await call(
      `/packages?limit=1&minPricePesos=765000&maxPricePesos=765000&guests=100&cursor=${encodeURIComponent(first.nextCursor)}`,
    ),
    200,
  );
  assert.deepEqual(
    new Set([first.packages[0].id, next.packages[0].id]),
    new Set(packages.slice(0, 2).map((p) => p.id)),
  );
  assert.equal(next.nextCursor, null);
  const guestResult = await read(
    await call(
      "/packages?minPricePesos=765000&maxPricePesos=765001&guests=151",
    ),
    200,
  );
  assert.deepEqual(
    guestResult.packages.map((p: { id: string }) => p.id),
    [packages[2].id],
  );
  await read(
    await call(
      `/packages?minPricePesos=765000&maxPricePesos=765000&guests=101&cursor=${encodeURIComponent(first.nextCursor)}`,
    ),
    400,
  );

  const withExtraGuests = await read(
    await call(
      "/packages?limit=1&minPricePesos=765002&maxPricePesos=765002&guests=65",
    ),
    200,
  );
  assert.deepEqual(
    withExtraGuests.packages.map(({ id }: { id: string }) => id),
    [packages[3].id],
  );
  assert.equal(withExtraGuests.nextCursor, null);

  const services: { id: string }[] = [];

  for (const [index, rate] of [
    [0, 765000],
    [1, 765000],
    [2, 765001],
  ]) {
    services.push(
      await createService({
        name: `Filter service ${index}`,
        description: "Filter test",
        basePriceMinor: rate * 100,
      }),
    );
  }

  const servicePage = await read(
    await call(
      "/services?pricingType=base_excess&limit=1&minPricePesos=765000&maxPricePesos=765000",
    ),
    200,
  );
  assert.ok(servicePage.nextCursor);
  const serviceNext = await read(
    await call(
      `/services?pricingType=base_excess&limit=1&minPricePesos=765000&maxPricePesos=765000&cursor=${encodeURIComponent(servicePage.nextCursor)}`,
    ),
    200,
  );
  assert.deepEqual(
    new Set([servicePage.services[0].id, serviceNext.services[0].id]),
    new Set(services.slice(0, 2).map((s) => s.id)),
  );
  assert.equal(serviceNext.nextCursor, null);
  await read(
    await call(
      `/services?pricingType=base_excess&minPricePesos=765001&cursor=${encodeURIComponent(servicePage.nextCursor)}`,
    ),
    400,
  );
  const fixedServices = [];

  for (const index of [0, 1])
    fixedServices.push(
      await createService({
        name: `Filter fixed service ${index}`,
        description: "Filter test",
        basePriceMinor: 76500000,
        pricingMode: "fixed",
      }),
    );

  const fixedPage = await read(
    await call(
      "/services?pricingType=fixed&limit=1&minPricePesos=765000&maxPricePesos=765000",
    ),
    200,
  );
  assert.equal(fixedPage.services.length, 1);
  assert.ok(fixedPage.nextCursor);
  const fixedNext = await read(
    await call(
      `/services?pricingType=fixed&limit=1&minPricePesos=765000&maxPricePesos=765000&cursor=${encodeURIComponent(fixedPage.nextCursor)}`,
    ),
    200,
  );
  assert.deepEqual(
    new Set([fixedPage.services[0].id, fixedNext.services[0].id]),
    new Set(fixedServices.map((s) => s.id)),
  );
  assert.equal(fixedNext.nextCursor, null);
  await read(
    await call(
      `/services?pricingType=base_excess&limit=1&minPricePesos=765000&maxPricePesos=765000&cursor=${encodeURIComponent(fixedPage.nextCursor)}`,
    ),
    400,
  );
  const smallRateService = await createService({
    name: "Filter small rate service",
    description: "Filter test",
    basePriceMinor: 1200,
  });
  const smallPriceResult = await read(
    await call(
      "/services?pricingType=base_excess&minPricePesos=12&maxPricePesos=12",
    ),
    200,
  );
  assert.ok(
    smallPriceResult.services.some(
      (s: { id: string }) => s.id === smallRateService.id,
    ),
  );
  assert.ok(
    smallPriceResult.services.every(
      (s: { pricingMode: string }) => s.pricingMode === "base_excess",
    ),
  );

  for (const query of [
    "minPricePesos=765000",
    "pricingType=unknown",
    "pricingType=fixed&minPricePesos=2&maxPricePesos=1",
    "pricingType=base_excess&minPricePesos=1.5",
  ])
    await read(await call(`/services?${query}`), 400);

  const unfiltered = await read(await call("/services?limit=50"), 200);
  assert.ok(
    unfiltered.services.some((s: { id: string }) => s.id === services[2].id),
  );

  for (const query of [
    "minPricePesos=",
    "maxPricePesos=-1",
    "minPricePesos=1.5",
    "guests=0",
    "guests=2147483648",
    "minPricePesos=2&maxPricePesos=1",
    "maxPricePesos=2147483648",
  ]) {
    await read(await call(`/packages?${query}`), 400);
  }

  await read(await call("/services?guests=10"), 400);
});

test("catalog structured fields persist, validate, and price with dual limits", async () => {
  const { calculateBaseExcessTotalMinor } =
    await import("@event-management/contracts/catalog-service-terms");

  const expectedColumns: Record<string, string[]> = {
    package_versions: [
      "duration_minutes",
      "default_down_payment_minor",
      "venue_id",
      "venue_is_optional",
      "contents",
    ],
    service_versions: [
      "category",
      "provider_type",
      "available_quantity",
      "available_unit",
      "minimum_lead_days",
      "pricing_mode",
      "base_price_minor",
      "included_pax",
      "included_minutes",
      "extra_pax_rate_minor",
      "extra_hour_rate_minor",
    ],
    venue_versions: [
      "included_minutes",
      "overtime_rate_minor",
      "setup_minutes",
      "cleanup_minutes",
      "house_rules",
    ],
    event_days_services: ["requested_pax"],
  };

  for (const [table, columns] of Object.entries(expectedColumns)) {
    const found = await pool.query(
      `select column_name from information_schema.columns
       where table_schema = 'public' and table_name = $1 and column_name = any($2::text[])`,
      [table, columns],
    );

    assert.deepEqual(
      found.rows.map((row) => row.column_name).sort(),
      [...columns].sort(),
      table,
    );
  }

  const removed = await pool.query(
    `select column_name from information_schema.columns
     where table_schema = 'public' and table_name = 'service_versions'
       and column_name in ('minimum_pax', 'maximum_pax', 'maximum_minutes')`,
  );
  assert.deepEqual(removed.rows, []);

  const base = {
    name: `Structured ${randomUUID()}`,
    description: "Structured pricing",
    ...servicePricing,
  };

  for (const override of [
    { pricingMode: "rate" },
    { category: "not-a-category" },
    { providerType: "external" },
    { availableQuantity: 2 },
    { basePriceMinor: -1 },
    { includedPax: 1.5 },
    { minimumPax: 10 },
    { maximumPax: 200 },
    { maximumMinutes: 480 },
    { includedPax: 100, extraPaxRateMinor: null },
    { includedMinutes: 120, extraHourRateMinor: null },
  ])
    await read(
      await call(
        "/admin/services",
        "POST",
        {
          ...base,
          name: `${base.name}-${randomUUID()}`,
          ...override,
        },
        adminCookie,
      ),
      400,
    );

  const service = await read(
    await call(
      "/admin/services",
      "POST",
      {
        ...base,
        category: "catering",
        providerType: "supplier",
        availableQuantity: 2,
        availableUnit: "team",
        minimumLeadDays: 3,
        pricingMode: "base_excess",
        basePriceMinor: 250000,
        includedPax: 100,
        includedMinutes: 240,
        extraPaxRateMinor: 15000,
        extraHourRateMinor: 20000,
      },
      adminCookie,
    ),
    201,
  );

  assert.equal(service.pricingMode, "base_excess");
  assert.equal(service.basePriceMinor, 250000);
  assert.equal(service.includedPax, 100);
  assert.equal("maximumMinutes" in service, false);
  assert.equal(service.category, "catering");

  const serviceRow = (
    await pool.query(
      `select pricing_mode, base_price_minor, included_pax, included_minutes,
              extra_pax_rate_minor, extra_hour_rate_minor, category, provider_type, available_quantity,
              available_unit, minimum_lead_days
       from services s join service_versions v on v.id = s.current_version_id where s.id = $1`,
      [service.id],
    )
  ).rows[0];
  assert.equal(serviceRow.pricing_mode, "base_excess");
  assert.equal(Number(serviceRow.base_price_minor), 250000);
  assert.equal(Number(serviceRow.extra_pax_rate_minor), 15000);
  assert.equal(Number(serviceRow.extra_hour_rate_minor), 20000);
  assert.equal(serviceRow.included_pax, 100);
  assert.equal(serviceRow.included_minutes, 240);
  assert.equal(serviceRow.category, "catering");
  assert.equal(serviceRow.provider_type, "supplier");
  assert.equal(serviceRow.available_quantity, 2);
  assert.equal(serviceRow.available_unit, "team");
  assert.equal(serviceRow.minimum_lead_days, 3);

  const reopenedService = await read(
    await call(`/admin/services/${service.id}`, "GET", undefined, adminCookie),
    200,
  );

  assert.equal(reopenedService.basePriceMinor, 250000);
  assert.equal(reopenedService.includedPax, 100);
  assert.equal(reopenedService.includedMinutes, 240);
  assert.equal(reopenedService.extraPaxRateMinor, 15000);
  assert.equal(reopenedService.extraHourRateMinor, 20000);

  const thumbnail = await read(
    await uploadCatalogMedia(
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]),
      "image/png",
    ),
    201,
  );
  const venue = await read(
    await call(
      "/admin/venues",
      "POST",
      {
        name: `Structured venue ${randomUUID()}`,
        description: "Structured venue",
        location: "Manila",
        maxGuests: 200,
        fixedPricePesos: null,
        includedMinutes: 180,
        overtimeRateMinor: 25000,
        setupMinutes: 60,
        cleanupMinutes: 30,
        houseRules: [{ title: "Noise", rule: "Music ends by 10pm" }],
        published: false,
        thumbnailMediaId: thumbnail.id,
      },
      adminCookie,
    ),
    201,
  );
  assert.equal(venue.includedMinutes, 180);
  assert.equal(venue.overtimeRateMinor, 25000);
  assert.equal(venue.setupMinutes, 60);
  assert.equal(venue.cleanupMinutes, 30);
  assert.deepEqual(venue.houseRules, [
    { title: "Noise", rule: "Music ends by 10pm" },
  ]);

  // Keep the foreign organizer as an unactivated draft so legacy /admin/*
  // routes stay available to the rest of this file.
  const otherOrganizer = (
    await pool.query(
      "insert into organizers (slug, name) values ($1, 'Other Org') returning id",
      [`other-${randomUUID()}`],
    )
  ).rows[0].id;
  const otherUser = (
    await pool.query(
      "insert into users (email, password_hash, role) values ($1, 'unused', 'customer') returning id",
      [`other-${randomUUID()}@example.test`],
    )
  ).rows[0].id;
  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'owner')",
    [otherOrganizer, otherUser],
  );

  const foreignVenue = (
    await insertVenueFixture(db, {
      organizer_id: otherOrganizer,
      name: "Foreign",
      max_guests: 200,
      slug: `foreign-${randomUUID()}`,
    }).then((row) => ({ rows: [row] }))
  ).rows[0].id;

  const contents = {
    inclusions: [
      { type: "item", name: "Banquet chairs", quantity: 100, unit: "item" },
      { type: "note", text: "Welcome drinks on arrival" },
    ],
    exclusions: ["Fireworks", "Corkage"],
  };

  for (const override of [
    { venueId: foreignVenue },
    {
      contents: {
        inclusions: [{ type: "service", service_id: randomUUID() }],
        exclusions: [],
      },
    },
    { durationMinutes: 0 },
    { defaultDownPaymentMinor: -5 },
    {
      contents: {
        inclusions: [{ type: "item", name: "x", quantity: 1.5, unit: "item" }],
        exclusions: [],
      },
    },
  ])
    await read(
      await call(
        "/admin/packages",
        "POST",
        {
          ...data,
          name: `Bad package ${randomUUID()}`,
          ...override,
        },
        adminCookie,
      ),
      400,
    );

  const pkg = await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        name: `Structured package ${randomUUID()}`,
        durationMinutes: 240,
        defaultDownPaymentMinor: 50000,
        venueId: venue.id,
        venueIsOptional: true,
        contents,
        services: [
          {
            ...packageService(service),
            ...ownSettings,
            includedPax: 100,
            includedMinutes: 240,
            allowExtraGuests: true,
            extraPaxRateMinor: 10000,
            allowExtraHours: true,
            extraHourRateMinor: 20000,
          },
        ],
      },
      adminCookie,
    ),
    201,
  );

  assert.equal(pkg.durationMinutes, 240);
  assert.equal(pkg.defaultDownPaymentMinor, 50000);
  assert.equal(pkg.venueId, venue.id);
  assert.equal(pkg.venueIsOptional, true);
  assert.deepEqual(pkg.contents, contents);
  const detail = await read(await call(`/packages/${pkg.id}`), 200);
  assert.equal(detail.services[0].includedPax, 100);
  assert.equal(detail.services[0].includedMinutes, 240);

  await read(
    await call(
      `/admin/services/${service.id}`,
      "PATCH",
      {
        ...base,
        name: service.name,
        basePriceMinor: 250000,
        includedPax: 110,
        includedMinutes: 300,
        extraPaxRateMinor: 15000,
        extraHourRateMinor: 20000,
        expectedUpdatedAt: service.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  const refreshedDetail = await read(await call(`/packages/${pkg.id}`), 200);
  assert.equal(refreshedDetail.services[0].includedPax, 100);
  assert.equal(refreshedDetail.services[0].includedMinutes, 240);
  const packageRow = (
    await pool.query(
      `select duration_minutes, default_down_payment_minor, venue_id,
              venue_is_optional, contents
       from packages p join package_versions v on v.id = p.current_version_id where p.id = $1`,
      [pkg.id],
    )
  ).rows[0];
  assert.equal(packageRow.duration_minutes, 240);
  assert.equal(Number(packageRow.default_down_payment_minor), 50000);
  assert.equal(packageRow.venue_id, venue.id);
  assert.equal(packageRow.venue_is_optional, true);
  assert.equal(packageRow.contents.inclusions[0].unit, "item");

  await read(
    await call(
      `/admin/services/${service.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    409,
  );
  await read(
    await call(
      `/admin/services/${service.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    409,
  );

  const emptied = await read(
    await call(
      `/admin/packages/${pkg.id}`,
      "PATCH",
      {
        ...data,
        name: pkg.name,
        durationMinutes: 240,
        defaultDownPaymentMinor: 50000,
        venueId: venue.id,
        venueIsOptional: true,
        contents: { inclusions: [], exclusions: ["Fireworks"] },
        services: [],
        expectedUpdatedAt: pkg.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(emptied.contents, {
    inclusions: [],
    exclusions: ["Fireworks"],
  });

  await read(
    await call(
      `/admin/services/${service.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    200,
  );
  await read(
    await call(
      `/admin/services/${service.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    409,
  );

  const pricingInput = {
    basePriceMinor: 100000n,
    pax: 110,
    minutes: 300,
    includedPax: 100,
    includedMinutes: 240,
    extraPaxRateMinor: 5000n,
    extraHourRateMinor: 8000n,
  };

  const under = calculateBaseExcessTotalMinor({
    ...pricingInput,
    pax: 80,
    minutes: 120,
  });
  assert.deepEqual(under, {
    ok: true,
    totalMinor: 100000n,
    extraPax: 0,
    extraHours: 0,
  });

  const noIncluded = calculateBaseExcessTotalMinor({
    ...pricingInput,
    pax: 500,
    minutes: 600,
    includedPax: null,
    includedMinutes: null,
  });
  assert.equal(noIncluded.ok, true);
  assert.equal(noIncluded.ok && noIncluded.totalMinor, 100000n);

  const excess = calculateBaseExcessTotalMinor(pricingInput);
  assert.deepEqual(excess, {
    ok: true,
    totalMinor: 100000n + 10n * 5000n + 1n * 8000n,
    extraPax: 10,
    extraHours: 1,
  });
  const example = {
    ...pricingInput,
    basePriceMinor: 1_500_000n,
    pax: 60,
    minutes: 300,
    includedPax: 50,
    includedMinutes: 180,
    extraPaxRateMinor: 10_000n,
    extraHourRateMinor: 100_000n,
  };
  const quoted = calculateBaseExcessTotalMinor(example);
  assert.equal(quoted.ok && quoted.totalMinor, 1_800_000n);
  const halfHour = calculateBaseExcessTotalMinor({
    ...example,
    pax: 50,
    minutes: 210,
  });
  assert.equal(halfHour.ok && halfHour.totalMinor, 1_600_000n);

  // 150 extra guests x 5000 and one extra hour; then 10 guests and 6 hours.
  assert.deepEqual(
    calculateBaseExcessTotalMinor({ ...pricingInput, pax: 250 }),
    { ok: true, totalMinor: 858000n, extraPax: 150, extraHours: 1 },
  );
  assert.deepEqual(
    calculateBaseExcessTotalMinor({ ...pricingInput, minutes: 600 }),
    { ok: true, totalMinor: 198000n, extraPax: 10, extraHours: 6 },
  );
  assert.deepEqual(
    calculateBaseExcessTotalMinor({
      ...pricingInput,
      extraHourRateMinor: null,
      minutes: 400,
    }),
    { ok: false, reason: "missing_rate" },
  );

  // This test runs before the published-organizer fixtures; remove its
  // published catalog rows so later public listings stay unaffected.
  await read(
    await call(`/admin/packages/${pkg.id}`, "DELETE", undefined, adminCookie),
    204,
  );
  await pool.query(
    "update venues set archived_at = now() where id = any($1::uuid[])",
    [[venue.id, foreignVenue]],
  );
});
test("gallery, add-ons and rate pricing round-trip", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);

  const upload = async () =>
    read(await uploadCatalogMedia(png, "image/png"), 201);

  const post = async (path: string, body: unknown, status = 201) =>
    read(await call(path, "POST", body, adminCookie), status);

  const update = async (path: string, body: unknown, method = "PATCH") =>
    read(await call(path, method, body, adminCookie), 200);

  const mediaExists = async (id: string) =>
    (await pool.query("select 1 from media_assets where id = $1", [id]))
      .rowCount === 1;

  const [cover, first, second, servicePhoto] = [
    await upload(),
    await upload(),
    await upload(),
    await upload(),
  ];
  const serviceInput = {
    name: `Rate service ${randomUUID()}`,
    description: "Priced per guest",
    eventType: "Christening",
    pricingMode: "rate",
    rateUnit: "pax",
    basePriceMinor: 25000,
    galleryMediaIds: [first.id, servicePhoto.id, first.id],
  };

  for (const invalid of [
    { rateUnit: null },
    { rateUnit: "day" },
    { minimumPax: 20 },
    { maximumPax: 100 },
    { maximumMinutes: 60 },
  ])
    await post("/admin/services", { ...serviceInput, ...invalid }, 400);

  const service = await post("/admin/services", serviceInput);
  assert.equal(service.pricingMode, "rate");
  assert.equal(service.rateUnit, "pax");
  assert.equal(service.eventType, "Christening");
  assert.deepEqual(service.gallery, [
    { id: first.id, url: `/v1/catalog-media/${first.id}` },
    { id: servicePhoto.id, url: `/v1/catalog-media/${servicePhoto.id}` },
  ]);

  const publicService = await read(await call(`/services/${service.id}`), 200);
  assert.deepEqual(publicService.gallery, service.gallery);
  assert.equal(publicService.rateUnit, "pax");
  const listed = await read(
    await call(
      "/services?pricingType=rate&minPricePesos=250&maxPricePesos=250&eventType=Christening",
    ),
    200,
  );
  assert.deepEqual(
    listed.services.map((item: { id: string }) => item.id),
    [service.id],
  );
  assert.equal((await app.request(service.gallery[0].url)).status, 200);

  // Omitted new fields keep their stored values on update.
  const { rateUnit, galleryMediaIds, ...olderClient } = serviceInput;
  const kept = await update(`/admin/services/${service.id}`, {
    ...olderClient,
    expectedUpdatedAt: service.updatedAt,
  });
  assert.equal(kept.rateUnit, rateUnit);
  assert.equal(kept.gallery.length, new Set(galleryMediaIds).size);

  // Fixed pricing ignores hidden included amounts.
  const fixed = await update(`/admin/services/${service.id}`, {
    ...olderClient,
    pricingMode: "fixed",
    basePriceMinor: 500000,
    includedPax: 500,
    includedMinutes: 600,
    expectedUpdatedAt: kept.updatedAt,
  });
  assert.equal(fixed.pricingMode, "fixed");
  assert.equal(fixed.rateUnit, null);
  assert.equal(fixed.includedPax, 500);

  const foreignOrganizer = (
    await pool.query(
      "insert into organizers (slug, name) values ($1, 'Gallery other') returning id",
      [`gallery-${randomUUID()}`],
    )
  ).rows[0].id;
  const foreignMedia = randomUUID();
  await pool.query(
    "insert into media_assets (id, organizer_id, kind, source, storage_key, mime_type, byte_size) values ($1,$2,'image','upload',$3,'image/png',9)",
    [foreignMedia, foreignOrganizer, `foreign/${foreignMedia}.png`],
  );

  // Legacy /admin/* routes need other organizers to stay unactivated drafts.
  const foreignOwner = (
    await pool.query(
      "insert into users (email, password_hash, role) values ($1, 'unused', 'customer') returning id",
      [`gallery-${randomUUID()}@example.test`],
    )
  ).rows[0].id;
  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'owner')",
    [foreignOrganizer, foreignOwner],
  );

  const addons = [
    { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 65000 },
    { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 0 },
  ];
  const packageInput = {
    ...data,
    name: `Gallery package ${randomUUID()}`,
    thumbnailMediaId: cover.id,
    galleryMediaIds: [second.id, cover.id],
    addons,
    eventType: "Graduation",
  };

  for (const invalid of [
    { galleryMediaIds: [foreignMedia] },
    { galleryMediaIds: [randomUUID()] },
    { galleryMediaIds: [servicePhoto.id] },
    { galleryMediaIds: Array.from({ length: 13 }, () => second.id) },
    { addons: [{ ...addons[0], unit: "day" }] },
    { addons: [{ ...addons[0], label: "x".repeat(81) }] },
    { addons: [{ ...addons[0], priceMinor: -1 }] },
    {
      addons: Array.from({ length: 11 }, (_, i) => ({
        ...addons[0],
        id: `addon-${i}`,
      })),
    },
  ])
    await post("/admin/packages", { ...packageInput, ...invalid }, 400);

  const pkg = await post("/admin/packages", packageInput);
  assert.deepEqual(pkg.addons, addons);
  assert.equal(pkg.eventType, "Graduation");
  assert.deepEqual(
    pkg.gallery.map((image: { id: string }) => image.id),
    [second.id, cover.id],
  );
  const publicPackage = await read(await call(`/packages/${pkg.id}`), 200);
  assert.deepEqual(publicPackage.addons, addons);
  assert.deepEqual(publicPackage.gallery, pkg.gallery);
  assert.equal((await app.request(pkg.gallery[0].url)).status, 200);
  await read(
    await call(
      `/admin/catalog-media/${second.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    409,
  );

  const emptied = await update(`/admin/packages/${pkg.id}`, {
    ...packageInput,
    galleryMediaIds: [],
    addons: [],
    expectedUpdatedAt: pkg.updatedAt,
  });
  assert.deepEqual(emptied.gallery, []);
  assert.deepEqual(emptied.addons, []);
  assert.equal(await mediaExists(second.id), false);
  assert.equal(await mediaExists(cover.id), true);

  const venuePhoto = await upload();
  const venueCover = await upload();
  const venueInput = {
    name: `Gallery venue ${randomUUID()}`,
    description: "Gallery venue",
    location: "Manila",
    maxGuests: 90,
    published: false,
    thumbnailMediaId: venueCover.id,
    galleryMediaIds: [venuePhoto.id],
  };
  await post(
    "/admin/venues",
    { ...venueInput, galleryMediaIds: [foreignMedia] },
    400,
  );
  const venue = await post("/admin/venues", venueInput);
  assert.deepEqual(venue.gallery, [
    { id: venuePhoto.id, url: `/v1/catalog-media/${venuePhoto.id}` },
  ]);
  assert.equal(await mediaExists(venuePhoto.id), true);
  // An update that omits the gallery keeps it.
  const { galleryMediaIds: _omitted, ...withoutGallery } = venueInput;
  const renamed = await update(
    `/admin/venues/${venue.id}`,
    {
      ...withoutGallery,
      description: "Updated",
      expectedUpdatedAt: venue.updatedAt,
    },
    "PUT",
  );
  assert.deepEqual(renamed.gallery, venue.gallery);
});

test("service totals cover rate units and rounding without limits", async () => {
  const { calculateServiceTotalMinor } =
    await import("@event-management/contracts/catalog-service-terms");
  const base = {
    pricingMode: "rate" as const,
    basePriceMinor: 101n,
    pax: 5,
    minutes: 30,
    includedPax: null,
    includedMinutes: null,
    extraPaxRateMinor: null,
    extraHourRateMinor: null,
  };

  const total = (override: object) => {
    const result = calculateServiceTotalMinor({ ...base, ...override });

    return result.ok ? result.totalMinor : result.reason;
  };

  assert.equal(total({ rateUnit: "pax" }), 505n);
  assert.equal(total({ rateUnit: "pax", pax: 11 }), 1111n);
  assert.equal(total({ rateUnit: "pax", pax: null }), "missing_pax");
  assert.equal(total({ rateUnit: "hour" }), 51n);
  assert.equal(total({ rateUnit: "hour", minutes: 121 }), 204n);
  assert.equal(total({ rateUnit: "hour", minutes: null }), "missing_minutes");
  assert.equal(total({ rateUnit: null }), "missing_rate_unit");
});

test("public package search matches literal name and description text before pagination", async () => {
  const term = `Package search ${randomUUID()} %_`;
  const packages = [];

  for (const [name, description, maxGuests] of [
    [term, "Matches the package name", 100],
    ["Search description fixture", term, 120],
    ["Search guest filter fixture", term, 50],
    ["Search wildcard fixture", term.replace("%_", "xy"), 120],
    ["Search archived fixture", term, 120],
  ] as const) {
    const item = await read(
      await call(
        "/admin/packages",
        "POST",
        { ...data, name, description, maxGuests },
        adminCookie,
      ),
      201,
    );

    if (name === "Search archived fixture")
      await read(
        await call(
          `/admin/packages/${item.id}/archive`,
          "POST",
          undefined,
          adminCookie,
        ),
        200,
      );

    packages.push(item);
  }

  const query = new URLSearchParams({
    guests: "100",
    limit: "1",
    search: ` ${term.toUpperCase()} `,
  });
  const first = await read(await call(`/packages?${query}`), 200);
  assert.equal(first.packages.length, 1);
  assert.ok(first.nextCursor);

  query.set("cursor", first.nextCursor);
  query.set("search", term.toUpperCase());
  const next = await read(await call(`/packages?${query}`), 200);
  assert.deepEqual(
    new Set([first.packages[0].id, next.packages[0].id]),
    new Set(packages.slice(0, 2).map((item) => item.id)),
  );
  assert.equal(next.nextCursor, null);

  query.set("search", "different search");
  await read(await call(`/packages?${query}`), 400);
  query.delete("search");
  await read(await call(`/packages?${query}`), 400);
  query.set("search", term.toUpperCase());
  query.set("guests", "101");
  await read(await call(`/packages?${query}`), 400);

  const unfiltered = await read(await call("/packages?limit=1"), 200);
  assert.ok(unfiltered.nextCursor);
  query.delete("guests");
  query.set("search", " ");
  query.set("cursor", unfiltered.nextCursor);
  await read(await call(`/packages?${query}`), 200);

  query.delete("cursor");
  query.set("search", "x".repeat(MAX_CATALOG_SEARCH_LENGTH));
  await read(await call(`/packages?${query}`), 200);
  query.set("search", "x".repeat(MAX_CATALOG_SEARCH_LENGTH + 1));
  await read(await call(`/packages?${query}`), 400);
  query.set("search", "\0");
  await read(await call(`/packages?${query}`), 400);
});

async function uploadCatalogMedia(
  bytes: Uint8Array,
  mime: string,
  cookie = adminCookie,
  organizerSlug?: string,
) {
  const form = new FormData();
  form.set("file", new Blob([Buffer.from(bytes)], { type: mime }), "media");

  return app.request("/v1/admin/catalog-media", {
    method: "POST",
    headers: {
      Cookie: cookie,
      ...(organizerSlug ? { "X-Organizer-Slug": organizerSlug } : {}),
    },
    body: form,
  });
}

function storageObjectPath(key: string) {
  return `/test/${key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
}

function assertStoredMedia(
  key: string,
  bytes: Uint8Array,
  contentType: string,
) {
  const stored = storedImages.get(storageObjectPath(key));
  assert.ok(stored, `Storage object is missing at ${key}`);
  assert.equal(stored.contentType, contentType);
  assert.deepEqual(stored.bytes, Buffer.from(bytes));
}

async function mediaStorageRecord(id: string) {
  const result = await pool.query(
    "SELECT id, created_by, storage_key, mime_type, kind FROM media_assets WHERE id=$1",
    [id],
  );
  assert.equal(result.rowCount, 1, `Media asset ${id} is missing`);

  return result.rows[0] as {
    id: string;
    created_by: string | null;
    storage_key: string | null;
    mime_type: string | null;
    kind: string;
  };
}

async function actorIdForCookie(cookie: string) {
  const token = cookie.slice("em_session=".length);
  const result = await pool.query(
    "SELECT user_id FROM sessions WHERE token_hash=$1",
    [hashSessionToken(token)],
  );
  assert.equal(result.rowCount, 1);

  return result.rows[0].user_id as string;
}

test("catalog media retains validation, streaming, permissions, and OpenAPI contracts", async () => {
  assert.deepEqual(await read(await call("/catalog-media/not-a-uuid"), 404), {
    error: "Media not found.",
  });
  assert.deepEqual(
    await read(
      await call(
        "/admin/catalog-media/not-a-uuid",
        "DELETE",
        undefined,
        adminCookie,
      ),
      404,
    ),
    { error: "Media not found." },
  );
  await read(await call("/admin/catalog-media/not-a-uuid", "DELETE"), 401);
  assert.deepEqual(
    await read(
      await call("/admin/catalog-media", "POST", {}, adminCookie),
      400,
    ),
    { error: "Invalid multipart form." },
  );

  const missing = new FormData();
  const duplicate = new FormData();
  duplicate.append(
    "file",
    new Blob(["first"], { type: "image/png" }),
    "first.png",
  );
  duplicate.append(
    "file",
    new Blob(["second"], { type: "image/png" }),
    "second.png",
  );

  for (const form of [missing, duplicate]) {
    const response = await app.request("/v1/admin/catalog-media", {
      method: "POST",
      headers: { Cookie: adminCookie },
      body: form,
    });
    assert.deepEqual(await read(response, 400), {
      error: "Choose one media file.",
    });
  }

  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const media = await read(await uploadCatalogMedia(bytes, "image/png"), 201);
  await read(await app.request(media.url), 404);
  await read(
    await app.request(media.url, { headers: { Cookie: customerCookie } }),
    404,
  );
  const preview = await app.request(media.url, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), bytes);

  const saved = await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        name: "Media route regression",
        galleryMediaIds: [media.id],
      },
      adminCookie,
    ),
    201,
  );
  const stream = await app.request(media.url);
  assert.equal(stream.status, 200);
  assert.equal(stream.headers.get("cache-control"), "no-cache");
  assert.equal(stream.headers.get("content-type"), "image/png");
  assert.equal(stream.headers.get("accept-ranges"), "bytes");
  assert.deepEqual(new Uint8Array(await stream.arrayBuffer()), bytes);
  const partial = await app.request(media.url, {
    headers: { Range: "bytes=4-7" },
  });
  assert.equal(partial.status, 206);
  assert.equal(
    partial.headers.get("content-range"),
    `bytes 4-7/${bytes.length}`,
  );
  assert.deepEqual(
    new Uint8Array(await partial.arrayBuffer()),
    bytes.slice(4, 8),
  );
  assert.equal(
    (await app.request(media.url, { headers: { Range: "bytes=100-200" } }))
      .status,
    416,
  );
  await read(
    await call(
      `/admin/catalog-media/${media.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    409,
  );
  await read(
    await call(
      `/admin/packages/${saved.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    200,
  );
  await read(await app.request(media.url), 404);
  await read(
    await call(`/admin/packages/${saved.id}`, "DELETE", undefined, adminCookie),
    204,
  );
  const pending = await read(await uploadCatalogMedia(bytes, "image/png"), 201);
  await read(
    await call(
      `/admin/catalog-media/${pending.id}`,
      "DELETE",
      undefined,
      customerCookie,
    ),
    403,
  );
  await read(
    await call(
      `/admin/catalog-media/${pending.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
  await read(
    await app.request(pending.url, { headers: { Cookie: adminCookie } }),
    404,
  );

  const spec = await (await app.request("/openapi.json")).json();
  assert.deepEqual(
    spec.paths["/v1/admin/catalog-media"].post.requestBody.content[
      "multipart/form-data"
    ].schema,
    {
      type: "object",
      required: ["file"],
      properties: { file: { type: "string", format: "binary" } },
    },
  );
  assert.ok(spec.paths["/v1/admin/catalog-media/{id}"].delete);
  assert.ok(spec.paths["/v1/catalog-media/{id}"].get.responses[206]);
  assert.ok(spec.paths["/v1/catalog-media/{id}"].get.responses[416]);
});

test("pending media stays private and cleanup preserves saved assets", async () => {
  const mp4 = new Uint8Array([
    0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115,
    111, 109,
  ]);
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  await read(await uploadCatalogMedia(mp4, "video/mp4", customerCookie), 403);
  await read(await uploadCatalogMedia(mp4, "image/png"), 400);
  // Listings show photos only, so catalog uploads refuse videos.
  await read(await uploadCatalogMedia(mp4, "video/mp4"), 400);
  const media = await read(await uploadCatalogMedia(png, "image/png"), 201);
  const thumbnail = await read(await uploadCatalogMedia(png, "image/png"), 201);
  const adminId = await actorIdForCookie(adminCookie);
  const pendingPhotoKey = `pending/${adminId}/${media.id}.png`;
  const pendingThumbnailKey = `pending/${adminId}/${thumbnail.id}.png`;
  assert.equal(
    (await mediaStorageRecord(media.id)).storage_key,
    pendingPhotoKey,
  );
  assert.equal((await mediaStorageRecord(media.id)).created_by, adminId);
  assert.equal(
    (await mediaStorageRecord(thumbnail.id)).storage_key,
    pendingThumbnailKey,
  );
  assertStoredMedia(pendingPhotoKey, png, "image/png");
  assertStoredMedia(pendingThumbnailKey, png, "image/png");
  await read(await app.request(media.url), 404);
  const c = {
    ...data,
    thumbnailMediaId: thumbnail.id,
    galleryMediaIds: [media.id],
  };
  const saved = await read(
    await call("/admin/packages", "POST", c, adminCookie),
    201,
  );
  const packagePhotoKey = `packages/${saved.id}/images/${media.id}.png`;
  const packageThumbnailKey = `packages/${saved.id}/images/${thumbnail.id}.png`;
  assert.equal(
    (await mediaStorageRecord(media.id)).storage_key,
    packagePhotoKey,
  );
  assert.equal(
    (await mediaStorageRecord(thumbnail.id)).storage_key,
    packageThumbnailKey,
  );
  assertStoredMedia(packagePhotoKey, png, "image/png");
  assertStoredMedia(packageThumbnailKey, png, "image/png");
  assert.equal(storedImages.has(storageObjectPath(pendingPhotoKey)), false);
  assert.equal(storedImages.has(storageObjectPath(pendingThumbnailKey)), false);
  assert.equal((await app.request(media.url)).status, 200);
  await read(
    await call(
      `/admin/catalog-media/${media.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    409,
  );
  await read(
    await call(
      `/admin/packages/${saved.id}`,
      "PATCH",
      { ...data, galleryMediaIds: [], expectedUpdatedAt: saved.updatedAt },
      adminCookie,
    ),
    200,
  );
  await read(await app.request(media.url), 404);
  assert.equal(
    (
      await pool.query("SELECT count(*) FROM media_assets WHERE id=$1", [
        media.id,
      ])
    ).rows[0].count,
    "0",
  );
  const pending = await read(await uploadCatalogMedia(png, "image/png"), 201);
  await read(
    await call(
      `/admin/catalog-media/${pending.id}`,
      "DELETE",
      undefined,
      customerCookie,
    ),
    403,
  );
  await read(
    await call(
      `/admin/catalog-media/${pending.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
  const spec: any = await (await app.request("/openapi.json")).json();
  assert.ok(spec.paths["/v1/admin/packages/{id}"].patch);
  assert.equal(spec.paths["/v1/admin/packages/{id}/publish"], undefined);
  await read(
    await call(`/admin/packages/${saved.id}`, "DELETE", undefined, adminCookie),
    204,
  );
});

test("stale pending uploads can be swept while referenced media survives", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const old = await read(await uploadCatalogMedia(png, "image/png"), 201);
  await pool.query(
    "UPDATE media_assets SET created_at=now()-interval '2 days' WHERE id=$1",
    [old.id],
  );
  const { cleanupStaleCatalogMediaService } =
    await import("../src/services/catalog-media/cleanup-stale-catalog-media.js");
  await cleanupStaleCatalogMediaService(db);
  assert.equal(
    (
      await pool.query("SELECT count(*) FROM media_assets WHERE id=$1", [
        old.id,
      ])
    ).rows[0].count,
    "0",
  );
  const media = await read(await uploadCatalogMedia(png, "image/png"), 201);
  const c = { ...data, galleryMediaIds: [media.id] };
  const saved = await read(
    await call("/admin/packages", "POST", c, adminCookie),
    201,
  );
  await pool.query(
    "UPDATE media_assets SET created_at=now()-interval '2 days' WHERE id=$1",
    [media.id],
  );
  await cleanupStaleCatalogMediaService(db);
  assert.equal((await app.request(media.url)).status, 200);
  await read(
    await call(`/admin/packages/${saved.id}`, "DELETE", undefined, adminCookie),
    204,
  );
});

test("catalog media promotion retries failed copies and reads through relocation", async () => {
  const { promoteOwnerCatalogMediaService } =
    await import("../src/services/catalog-media/promote-catalog-media.js");
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const media = await read(await uploadCatalogMedia(png, "image/png"), 201);
  const pendingKey = `pending/${await actorIdForCookie(adminCookie)}/${media.id}.png`;
  const content = {
    ...data,
    name: `Promotion retry ${randomUUID()}`,
    galleryMediaIds: [media.id],
  };

  let saved: any;
  failStorageWrites = true;

  try {
    saved = await read(
      await call("/admin/packages", "POST", content, adminCookie),
      201,
    );
  } finally {
    failStorageWrites = false;
  }

  const destinationKey = `packages/${saved.id}/images/${media.id}.png`;
  assert.equal((await mediaStorageRecord(media.id)).storage_key, pendingKey);
  assertStoredMedia(pendingKey, png, "image/png");
  assert.equal(storedImages.has(storageObjectPath(destinationKey)), false);

  let promotionResult: unknown;
  beforeStorageGet = {
    path: storageObjectPath(pendingKey),
    callback: async () => {
      promotionResult = await promoteOwnerCatalogMediaService(db, {
        kind: "package",
        id: saved.id,
      });
    },
  };
  const readDuringMove = await app.request(media.url);
  assert.equal(beforeStorageGet, undefined);
  assert.ok(promotionResult !== undefined);
  assert.equal(readDuringMove.status, 200);
  assert.deepEqual(new Uint8Array(await readDuringMove.arrayBuffer()), png);
  assert.equal(
    (await mediaStorageRecord(media.id)).storage_key,
    destinationKey,
  );
  assertStoredMedia(destinationKey, png, "image/png");
  assert.equal(storedImages.has(storageObjectPath(pendingKey)), false);

  const noSuchKeyMedia = await read(
    await uploadCatalogMedia(png, "image/png"),
    201,
  );
  const noSuchKeyPendingKey = `pending/${await actorIdForCookie(adminCookie)}/${noSuchKeyMedia.id}.png`;
  const noSuchKeyContent = {
    ...data,
    name: `NoSuchKey promotion retry ${randomUUID()}`,
    galleryMediaIds: [noSuchKeyMedia.id],
  };
  let noSuchKeyPackage: any;
  failStorageWrites = true;

  try {
    noSuchKeyPackage = await read(
      await call("/admin/packages", "POST", noSuchKeyContent, adminCookie),
      201,
    );
  } finally {
    failStorageWrites = false;
  }

  const noSuchKeyDestinationKey = `packages/${noSuchKeyPackage.id}/images/${noSuchKeyMedia.id}.png`;
  assert.equal(
    (await mediaStorageRecord(noSuchKeyMedia.id)).storage_key,
    noSuchKeyPendingKey,
  );
  assertStoredMedia(noSuchKeyPendingKey, png, "image/png");
  beforeStorageGet = {
    path: storageObjectPath(noSuchKeyPendingKey),
    callback: () =>
      promoteOwnerCatalogMediaService(db, {
        kind: "package",
        id: noSuchKeyPackage.id,
      }).then(() => undefined),
  };
  let noSuchKeyRead: Response;
  missingStorageGetWithCode = true;

  try {
    noSuchKeyRead = await app.request(noSuchKeyMedia.url);
  } finally {
    missingStorageGetWithCode = false;
  }

  assert.equal(beforeStorageGet, undefined);
  assert.equal(noSuchKeyRead!.status, 200);
  assert.deepEqual(new Uint8Array(await noSuchKeyRead!.arrayBuffer()), png);
  assert.equal(
    (await mediaStorageRecord(noSuchKeyMedia.id)).storage_key,
    noSuchKeyDestinationKey,
  );
  assert.equal(storedImages.has(storageObjectPath(noSuchKeyPendingKey)), false);
  assertStoredMedia(noSuchKeyDestinationKey, png, "image/png");

  const retainedMedia = await read(
    await uploadCatalogMedia(png, "image/png"),
    201,
  );
  const retainedPendingKey = `pending/${await actorIdForCookie(adminCookie)}/${retainedMedia.id}.png`;
  const retainedContent = {
    ...data,
    name: `Promotion delete retry ${randomUUID()}`,
    galleryMediaIds: [retainedMedia.id],
  };
  let retainedPackage: any;
  failStorageDeletes = true;

  try {
    retainedPackage = await read(
      await call("/admin/packages", "POST", retainedContent, adminCookie),
      201,
    );
  } finally {
    failStorageDeletes = false;
  }

  const retainedDestinationKey = `packages/${retainedPackage.id}/images/${retainedMedia.id}.png`;
  assert.equal(
    (await mediaStorageRecord(retainedMedia.id)).storage_key,
    retainedDestinationKey,
  );
  assertStoredMedia(retainedPendingKey, png, "image/png");
  assertStoredMedia(retainedDestinationKey, png, "image/png");
  const retainedRead = await app.request(retainedMedia.url);
  assert.equal(retainedRead.status, 200);
  assert.deepEqual(new Uint8Array(await retainedRead.arrayBuffer()), png);

  await read(
    await call(
      `/admin/packages/${retainedPackage.id}`,
      "PATCH",
      { ...retainedContent, expectedUpdatedAt: retainedPackage.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.equal(storedImages.has(storageObjectPath(retainedPendingKey)), false);
  assertStoredMedia(retainedDestinationKey, png, "image/png");
});

test("stale package saves leave new media pending and untouched", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const packageContent = {
    ...data,
    name: `Stale media save ${randomUUID()}`,
  };
  const created = await read(
    await call("/admin/packages", "POST", packageContent, adminCookie),
    201,
  );
  const advanced = await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      {
        ...packageContent,
        name: `${packageContent.name} updated`,
        expectedUpdatedAt: created.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  const media = await read(await uploadCatalogMedia(png, "image/png"), 201);
  const pendingKey = `pending/${await actorIdForCookie(adminCookie)}/${media.id}.png`;
  await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      {
        ...packageContent,
        galleryMediaIds: [media.id],
        expectedUpdatedAt: created.updatedAt,
      },
      adminCookie,
    ),
    409,
  );
  assert.equal((await mediaStorageRecord(media.id)).storage_key, pendingKey);
  assertStoredMedia(pendingKey, png, "image/png");
  assert.equal(advanced.name, `${packageContent.name} updated`);
  await read(
    await call(
      `/admin/catalog-media/${media.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
  assert.equal(storedImages.has(storageObjectPath(pendingKey)), false);
});

test("concurrent listings cannot claim the same uploads in opposite thumbnail and gallery roles", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const first = await read(await uploadCatalogMedia(png, "image/png"), 201);
  const second = await read(await uploadCatalogMedia(png, "image/png"), 201);

  const results = await Promise.all(
    [first, second].map((thumbnail, index) => {
      return call(
        "/admin/packages",
        "POST",
        {
          ...data,
          name: "Concurrent listing " + index,
          thumbnailMediaId: thumbnail.id,
          galleryMediaIds: [index === 0 ? second.id : first.id],
        },
        adminCookie,
      );
    }),
  );

  assert.deepEqual(
    results.map((response) => response.status).sort(),
    [201, 400],
  );
});

test("admin archived media is private and unclaimed uploads cannot be taken by another admin", async () => {
  const token = randomUUID();
  const user = await db
    .insertInto("users")
    .values({
      email: `admin-${randomUUID()}@example.test`,
      password_hash: "unused",
      role: "admin",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("organizer_memberships")
    .values({
      organizer_id: testOrganizerId,
      user_id: user.id,
      role: "admin",
    })
    .execute();
  await db
    .insertInto("sessions")
    .values({
      user_id: user.id,
      token_hash: hashSessionToken(token),
      expires_at: new Date(Date.now() + 3600000),
    })
    .execute();
  const other = `em_session=${token}`;
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);

  for (const kind of ["packages", "services"] as const) {
    const thumbnail = await read(
      await uploadCatalogMedia(png, "image/png"),
      201,
    );
    const base =
      kind === "packages"
        ? data
        : {
            description: "Gallery",
            ...servicePricing,
          };
    const listing = {
      ...base,
      name: "Shared thumbnail " + kind,
      thumbnailMediaId: thumbnail.id,
    };
    await read(await call("/admin/" + kind, "POST", listing, other), 400);
    const saved = await read(
      await call("/admin/" + kind, "POST", listing, adminCookie),
      201,
    );
    const updated = await read(
      await call(
        "/admin/" + kind + "/" + saved.id,
        "PATCH",
        {
          ...listing,
          galleryMediaIds: [thumbnail.id],
          expectedUpdatedAt: saved.updatedAt,
        },
        other,
      ),
      200,
    );
    assert.equal(updated.gallery[0].id, thumbnail.id);
    assert.equal(updated.imageUrl, thumbnail.url);
  }

  const media = await read(await uploadCatalogMedia(png, "image/png"), 201);
  assert.equal((await app.request(media.url)).status, 404);
  assert.equal(
    (await app.request(media.url, { headers: { Cookie: adminCookie } })).status,
    200,
  );
  const c = { ...data, galleryMediaIds: [media.id] };
  await read(await call("/admin/packages", "POST", c, other), 400);
  const uppercase = { ...c, galleryMediaIds: [media.id.toUpperCase()] };
  await read(await call("/admin/packages", "POST", uppercase, other), 400);
  const pkg = await read(
    await call("/admin/packages", "POST", uppercase, adminCookie),
    201,
  );
  assert.equal(pkg.gallery[0].id, media.id);
  assert.equal(
    (
      await pool.query(
        "SELECT gallery_media_ids[1] AS id FROM packages WHERE id=$1",
        [pkg.id],
      )
    ).rows[0].id,
    media.id,
  );
  const edit = await read(
    await call(
      `/admin/packages/${pkg.id}`,
      "PATCH",
      {
        ...c,
        name: "Other administrator edit",
        expectedUpdatedAt: pkg.updatedAt,
      },
      other,
    ),
    200,
  );
  await read(
    await call(`/admin/packages/${pkg.id}/archive`, "POST", undefined, other),
    200,
  );
  assert.equal((await app.request(media.url)).status, 404);
  assert.equal(
    (await app.request(media.url, { headers: { Cookie: customerCookie } }))
      .status,
    404,
  );
  const archivedMedia = await app.request(media.url, {
    headers: { Cookie: other },
  });
  assert.equal(archivedMedia.status, 200);
  assert.equal(archivedMedia.headers.get("cache-control"), "private, no-store");
  await read(
    await call(`/admin/packages/${edit.id}`, "DELETE", undefined, other),
    204,
  );
});

test("new package inclusions need an active service while saved ones stay", async () => {
  const service = await createService({
    name: `Archived ${randomUUID()}`,
    description: "Coverage",
  });
  const services = [packageService(service)];

  const create = (name: string) =>
    call("/admin/packages", "POST", { ...data, name, services }, adminCookie);

  const saved = await read(await create(`Kept ${randomUUID()}`), 201);
  await pool.query("UPDATE services SET archived_at=now() WHERE id=$1", [
    service.id,
  ]);
  const rejected = await read(await create(`New ${randomUUID()}`), 400);
  assert.match(rejected.error, /An included service is unavailable/);
  const kept = await read(
    await call(
      `/admin/packages/${saved.id}`,
      "PATCH",
      {
        ...data,
        name: saved.name,
        services,
        expectedUpdatedAt: saved.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  assert.equal(kept.services[0].serviceId, service.id);
});

test("rate conversion and concurrent package inclusion cannot both succeed", async () => {
  const service = await createService({
    name: `Race ${randomUUID()}`,
    description: "Race",
  });
  const packageName = `Race package ${randomUUID()}`;
  const [conversion, inclusion] = await Promise.all([
    call(
      `/admin/services/${service.id}`,
      "PATCH",
      {
        name: service.name,
        description: service.description,
        pricingMode: "rate",
        rateUnit: "hour",
        basePriceMinor: 50000,
        expectedUpdatedAt: service.updatedAt,
      },
      adminCookie,
    ),
    call(
      "/admin/packages",
      "POST",
      {
        ...data,
        name: packageName,
        services: [packageService(service)],
      },
      adminCookie,
    ),
  ]);
  assert.ok(
    (conversion.status === 200 && [400, 409].includes(inclusion.status)) ||
      (conversion.status === 409 && inclusion.status === 201),
    `conversion ${conversion.status}, inclusion ${inclusion.status}`,
  );

  if (conversion.status === 409)
    assert.match((await conversion.json()).error, new RegExp(packageName));

  const included = await createService({
    name: `Regular ${randomUUID()}`,
    description: "Regular",
  });
  const pkg = await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        name: `Named ${randomUUID()}`,
        services: [packageService(included)],
      },
      adminCookie,
    ),
    201,
  );
  const refused = await read(
    await call(
      `/admin/services/${included.id}`,
      "PATCH",
      {
        name: included.name,
        description: included.description,
        pricingMode: "rate",
        rateUnit: "pax",
        basePriceMinor: 50000,
        expectedUpdatedAt: included.updatedAt,
      },
      adminCookie,
    ),
    409,
  );
  assert.deepEqual(refused.packages, [{ id: pkg.id, name: pkg.name }]);
});

test("catalog transport boundaries are enforced", async () => {
  const { CATALOG_JSON_BODY_LIMIT_BYTES } =
    await import("../src/constants/http.js");
  const { MAX_IMAGE_SIZE_BYTES } =
    await import("@event-management/contracts/limits/images");
  const oversized = await app.request("/v1/admin/packages", {
    method: "POST",
    headers: { Cookie: adminCookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      padding: "a".repeat(CATALOG_JSON_BODY_LIMIT_BYTES),
    }),
  });
  assert.equal(oversized.status, 413);
  await read(
    await uploadCatalogMedia(
      new Uint8Array(MAX_IMAGE_SIZE_BYTES + 1),
      "image/png",
    ),
    413,
  );
});

test("service media is promoted, hidden on archive, and removed on delete", async () => {
  const image = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const photo = await read(await uploadCatalogMedia(image, "image/png"), 201);
  const created = await createService({
    name: "Media service",
    description: "Summary",
    galleryMediaIds: [photo.id],
  });
  const adminId = await actorIdForCookie(adminCookie);
  const key = `services/${created.id}/images/${photo.id}.png`;
  assert.equal((await mediaStorageRecord(photo.id)).storage_key, key);
  assertStoredMedia(key, image, "image/png");
  assert.equal(
    storedImages.has(storageObjectPath(`pending/${adminId}/${photo.id}.png`)),
    false,
  );
  assert.equal((await call(`/catalog-media/${photo.id}`)).status, 200);
  await read(
    await call(
      `/admin/services/${created.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal((await call(`/catalog-media/${photo.id}`)).status, 404);
  assert.equal(
    (await call(`/catalog-media/${photo.id}`, "GET", undefined, adminCookie))
      .status,
    200,
  );
  await read(
    await call(
      `/admin/services/${created.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
  assert.equal(
    (await pool.query("SELECT id FROM media_assets WHERE id=$1", [photo.id]))
      .rowCount,
    0,
  );
});

test("AC-12: booking-owned packages copy service terms and isolate media", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const media = await read(await uploadCatalogMedia(png, "image/png"), 201);
  const thumbnail = await read(await uploadCatalogMedia(png, "image/png"), 201);
  const extraService = await createService({
    name: `Extra ${randomUUID()}`,
    description: "Coverage",
  });
  const privateIncludedService = await createService({
    name: `Private inclusion ${randomUUID()}`,
    description: "Coverage",
  });
  const content = {
    ...data,
    name: `Original ${randomUUID()}`,
    durationMinutes: 120,
    thumbnailMediaId: thumbnail.id,
    galleryMediaIds: [media.id],
    services: [packageService(privateIncludedService)],
  };
  const original = await read(
    await call("/admin/packages", "POST", content, adminCookie),
    201,
  );
  const adminId = await actorIdForCookie(adminCookie);
  const sourceMediaKey = `packages/${original.id}/images/${media.id}.png`;
  const sourceThumbnailKey = `packages/${original.id}/images/${thumbnail.id}.png`;
  assert.equal(
    (await mediaStorageRecord(media.id)).storage_key,
    sourceMediaKey,
  );
  assertStoredMedia(sourceMediaKey, png, "image/png");
  assert.equal(
    (await mediaStorageRecord(thumbnail.id)).storage_key,
    sourceThumbnailKey,
  );
  assertStoredMedia(sourceThumbnailKey, png, "image/png");
  assert.equal(
    storedImages.has(storageObjectPath(`pending/${adminId}/${media.id}.png`)),
    false,
  );
  assert.equal(
    storedImages.has(
      storageObjectPath(`pending/${adminId}/${thumbnail.id}.png`),
    ),
    false,
  );
  const bookingInput = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    requestedDays: [
      {
        date: "2099-01-02",
        startsAt: "2099-01-02T08:00:00Z",
        endsAt: "2099-01-02T10:00:00Z",
        guestCount: 50,
        packageId: original.id,
      },
      {
        date: "2099-01-03",
        startsAt: "2099-01-03T08:00:00Z",
        endsAt: "2099-01-03T10:00:00Z",
        guestCount: 60,
        services: [{ serviceId: extraService.id }],
      },
    ],
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
  };
  const booking = (
    await read(
      await call("/booking-requests", "POST", bookingInput, customerCookie),
      201,
    )
  ).bookingRequest;
  const dayId = booking.eventDays[0].id;
  const siblingId = booking.eventDays[1].id;
  assert.equal(booking.eventDays[1].packageId, null);
  const before = await read(
    await call(
      `/admin/booking-requests/${booking.id}/package?eventDayId=${dayId}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  const save = {
    ...content,
    eventDayId: dayId,
    // The editor does not send a thumbnail change when the source image is untouched.
    thumbnailMediaId: undefined,
    expectedUpdatedAt: before.package.updatedAt,
    expectedBookingUpdatedAt: before.bookingUpdatedAt,
    services: undefined,
  };

  const duplicate = (unit: "guest" | "hour") => [
    { id: "one", label: "One", unit, priceMinor: 100 },
    { id: "two", label: "Two", unit, priceMinor: 100 },
  ];

  for (const addons of [duplicate("guest"), duplicate("hour")]) {
    const regularError = await read(
      await call(
        "/admin/packages",
        "POST",
        { ...data, name: `Duplicate ${randomUUID()}`, addons },
        adminCookie,
      ),
      400,
    );
    const privateError = await read(
      await call(
        `/admin/booking-requests/${booking.id}/custom-package`,
        "POST",
        { ...save, addons },
        adminCookie,
      ),
      400,
    );
    assert.match(
      regularError.error,
      /Only one per-(guest|hour) add-on is allowed/,
    );
    assert.match(
      privateError.error,
      /Only one per-(guest|hour) add-on is allowed/,
    );
  }

  await read(
    await call(
      `/admin/booking-requests/${booking.id}/custom-package`,
      "POST",
      { ...save, services: [{}] },
      adminCookie,
    ),
    400,
  );
  // An organizer with a pending owner keeps this single-organizer route open.
  const foreign = (
    await pool.query(
      `WITH organizer AS (
         INSERT INTO organizers(slug,name) VALUES ($1,'Other') RETURNING id
       ), owner AS (
         INSERT INTO users(email,password_hash,role)
         VALUES ($2,'unused','customer') RETURNING id
       ), membership AS (
         INSERT INTO organizer_memberships(organizer_id,user_id,role)
         SELECT organizer.id,owner.id,'owner' FROM organizer,owner
       )
       SELECT organizer.id AS organizer FROM organizer`,
      [`other-${randomUUID()}`, `other-${randomUUID()}@example.test`],
    )
  ).rows[0];

  const foreignListing = await insertServiceFixture(db, {
    organizer_id: foreign.organizer,
    slug: "foreign",
    name: "Foreign",
    description: "Other organizer",
  });

  for (const serviceId of [foreignListing.id, randomUUID()]) {
    const rejected = await read(
      await call(
        `/admin/booking-requests/${booking.id}/custom-package`,
        "POST",
        {
          ...save,
          services: [
            packageService({ id: serviceId, serviceVersionId: randomUUID() }),
          ],
        },
        adminCookie,
      ),
      400,
    );
    assert.match(rejected.error, /An included service is unavailable/);
  }

  await pool.query("UPDATE services SET deleted_at=now() WHERE id=$1", [
    foreignListing.id,
  ]);

  const saved = await read(
    await call(
      `/admin/booking-requests/${booking.id}/custom-package`,
      "POST",
      save,
      adminCookie,
    ),
    200,
  );
  const custom = saved.package;
  assert.equal(custom.services[0].serviceId, privateIncludedService.id);
  const rejectedSwitch = await read(
    await call(
      `/admin/services/${privateIncludedService.id}`,
      "PATCH",
      {
        name: privateIncludedService.name,
        description: privateIncludedService.description,
        pricingMode: "rate",
        rateUnit: "hour",
        basePriceMinor: 10000,
        expectedUpdatedAt: privateIncludedService.updatedAt,
      },
      adminCookie,
    ),
    409,
  );
  assert.ok(
    rejectedSwitch.packages.some(({ id }: { id: string }) => id === custom.id),
  );
  const copiedMediaId = custom.gallery[0].id;
  const copiedMediaKey = `bookings/${booking.id}/custom-package/images/${copiedMediaId}.png`;
  const copiedThumbnailId = custom.imageUrl.split("/").at(-1)!;
  const copiedThumbnailKey = `bookings/${booking.id}/custom-package/images/${copiedThumbnailId}.png`;
  assert.notEqual(custom.id, original.id);
  assert.notEqual(copiedMediaId, media.id);
  assert.notEqual(copiedThumbnailId, thumbnail.id);
  assert.equal(
    (await mediaStorageRecord(copiedMediaId)).storage_key,
    copiedMediaKey,
  );
  assert.equal((await mediaStorageRecord(copiedMediaId)).created_by, adminId);
  assertStoredMedia(copiedMediaKey, png, "image/png");
  assertStoredMedia(sourceMediaKey, png, "image/png");
  assert.equal(
    (await mediaStorageRecord(copiedThumbnailId)).storage_key,
    copiedThumbnailKey,
  );
  assert.equal(
    (await mediaStorageRecord(copiedThumbnailId)).created_by,
    adminId,
  );
  assertStoredMedia(copiedThumbnailKey, png, "image/png");
  assertStoredMedia(sourceThumbnailKey, png, "image/png");
  assert.equal(custom.name, original.name);
  assert.equal(custom.packageType, "custom");
  assert.deepEqual(custom.services, original.services);
  assert.equal(custom.customForBookingRequestId, booking.id);
  assert.equal(saved.bookingRequest.eventDays[0].packageId, original.id);
  const managed = await read(
    await call(
      `/admin/booking-requests/${booking.id}/package?eventDayId=${dayId}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(managed.package.id, original.id);
  assert.equal(managed.customPackage.id, custom.id);
  const customerBeforeSelection = await read(
    await call(
      `/booking-requests/${booking.id}/package?eventDayId=${dayId}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(customerBeforeSelection.package.id, original.id);
  assert.equal("customPackage" in customerBeforeSelection, false);
  assert.equal(
    (
      await app.request(custom.imageUrl, {
        headers: { Cookie: customerCookie },
      })
    ).status,
    404,
  );
  assert.notEqual(custom.imageUrl, media.url);
  assert.equal((await app.request(custom.imageUrl)).status, 404);
  const otherToken = randomUUID();
  const other = await db
    .insertInto("users")
    .values({
      email: `${randomUUID()}@example.test`,
      password_hash: "unused",
      role: "customer",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("sessions")
    .values({
      user_id: other.id,
      token_hash: hashSessionToken(otherToken),
      expires_at: new Date(Date.now() + 3600000),
    })
    .execute();
  const otherCookie = `em_session=${otherToken}`;
  await read(
    await call(
      `/booking-requests/${booking.id}/package?eventDayId=${dayId}`,
      "GET",
      undefined,
      otherCookie,
    ),
    404,
  );
  assert.equal(
    (await app.request(custom.imageUrl, { headers: { Cookie: otherCookie } }))
      .status,
    404,
  );
  await saveDaySelections(booking, dayId, { packageId: custom.id });
  await saveDaySelections(booking, siblingId, {
    packageId: custom.id,
    endsAt: bookingInput.requestedDays[1].endsAt,
  });
  const sibling = await read(
    await call(
      `/booking-requests/${booking.id}/package?eventDayId=${siblingId}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(sibling.package.id, custom.id);
  const privateMedia = await app.request(custom.imageUrl, {
    headers: { Cookie: customerCookie, Range: "bytes=0-3" },
  });
  assert.equal(privateMedia.status, 206);
  assert.equal(privateMedia.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(
    new Uint8Array(await privateMedia.arrayBuffer()),
    png.slice(0, 4),
  );
  await read(await call(`/packages/${custom.id}`), 404);
  await read(
    await call(`/admin/packages/${custom.id}`, "GET", undefined, adminCookie),
    404,
  );
  await read(
    await call(
      "/booking-requests",
      "POST",
      {
        ...bookingInput,
        submissionKey: randomUUID(),
        requestedDays: [
          { date: "2099-01-02", guestCount: 25, packageId: custom.id },
        ],
      },
      customerCookie,
    ),
    409,
  );
  await read(
    await call(
      `/admin/booking-requests/${booking.id}/custom-package`,
      "POST",
      save,
      adminCookie,
    ),
    409,
  );
  await read(
    await call(
      `/admin/booking-requests/${booking.id}/custom-package`,
      "PATCH",
      {
        ...content,
        eventDayId: dayId,
        name: "Changed",
        galleryMediaIds: [copiedMediaId],
        thumbnailMediaId: copiedThumbnailId,
        expectedUpdatedAt: custom.updatedAt,
        expectedBookingUpdatedAt: before.bookingUpdatedAt,
      },
      adminCookie,
    ),
    409,
  );
  const edit = await read(
    await call(
      `/admin/booking-requests/${booking.id}/custom-package`,
      "PATCH",
      {
        ...content,
        eventDayId: dayId,
        name: "Changed",
        galleryMediaIds: [copiedMediaId],
        thumbnailMediaId: copiedThumbnailId,
        expectedUpdatedAt: custom.updatedAt,
        expectedBookingUpdatedAt: (
          await read(
            await call(
              `/admin/booking-requests/${booking.id}/package?eventDayId=${dayId}`,
              "GET",
              undefined,
              adminCookie,
            ),
            200,
          )
        ).bookingUpdatedAt,
      },
      adminCookie,
    ),
    200,
  );
  assert.equal(edit.package.name, "Changed");
  const firstQuote = await sendDayQuotation(booking.id, dayId, 100000);
  const siblingQuote = await sendDayQuotation(booking.id, siblingId, 200000);
  assert.equal(firstQuote.totalAmountMinor, 100000);
  // The sibling day still selects a service that is not a package inclusion,
  // so its PHP 500 base price is charged as its own line.
  assert.equal(siblingQuote.totalAmountMinor, 250000);
  assert.equal(firstQuote.items[0].packageId, custom.id);
  assert.equal(siblingQuote.items[0].packageId, custom.id);
  const siblingAfterQuotes = await read(
    await call(
      `/booking-requests/${booking.id}/package?eventDayId=${siblingId}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(
    siblingAfterQuotes.package.price.amountMinor,
    custom.price.amountMinor,
  );
  const historyResponse = await call(
    `/admin/booking-requests/${booking.id}/package-history?eventDayId=${dayId}`,
    "GET",
    undefined,
    adminCookie,
  );
  assert.equal(
    historyResponse.headers.get("cache-control"),
    "private, no-store",
  );
  const history = (await read(historyResponse, 200)).history;
  assert.equal(history.length, 2);
  assert.equal(history[0].before.name, original.name);
  assert.equal(history[0].after.name, "Changed");

  for (const snapshot of [history[0].before, history[0].after]) {
    assert.equal(snapshot.services[0].serviceId, privateIncludedService.id);
    assert.equal(
      snapshot.services[0].includedPax,
      content.services[0].includedPax,
    );
    assert.equal(
      snapshot.services[0].allowExtraGuests,
      content.services[0].allowExtraGuests,
    );
    assert.equal("standalone" in snapshot.services[0], false);
  }

  assert.equal(
    (await read(await call(`/packages/${original.id}`), 200)).name,
    original.name,
  );
  await read(
    await call(
      `/admin/packages/${original.id}`,
      "PATCH",
      {
        ...content,
        galleryMediaIds: [],
        thumbnailMediaId: null,
        expectedUpdatedAt: original.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  assert.equal((await app.request(media.url)).status, 404);
  assert.equal(storedImages.has(storageObjectPath(sourceMediaKey)), false);
  assert.equal(storedImages.has(storageObjectPath(sourceThumbnailKey)), false);
  assertStoredMedia(copiedMediaKey, png, "image/png");
  assertStoredMedia(copiedThumbnailKey, png, "image/png");
  assert.deepEqual(
    new Uint8Array(
      await (
        await app.request(edit.package.imageUrl, {
          headers: { Cookie: customerCookie },
        })
      ).arrayBuffer(),
    ),
    png,
  );
});

test("quotations do not retain removed package media or grant historical media access", async () => {
  const { cleanupStaleCatalogMediaService } =
    await import("../src/services/catalog-media/cleanup-stale-catalog-media.js");
  const media = await read(
    await uploadCatalogMedia(
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]),
      "image/png",
    ),
    201,
  );
  const content = {
    ...data,
    name: `Quotation media ${randomUUID()}`,
    durationMinutes: 120,
    galleryMediaIds: [media.id],
  };
  const pkg = await read(
    await call("/admin/packages", "POST", content, adminCookie),
    201,
  );
  const booking = (
    await read(
      await call(
        "/booking-requests",
        "POST",
        {
          submissionKey: randomUUID(),
          eventType: "Wedding",
          requestedDays: [
            {
              date: "2099-01-02",
              guestCount: 25,
              startsAt: "2099-01-02T08:00:00Z",
              endsAt: "2099-01-02T10:00:00Z",
              packageId: pkg.id,
            },
          ],
          timeZone: "Asia/Manila",
          contactName: "Customer",
          phoneNumber: "09123456789",
        },
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
  const dayId = booking.eventDays[0].id;
  const sent = await sendDayQuotation(booking.id, dayId);
  // Selected and quoted packages can only be archived.
  await read(
    await call(`/admin/packages/${pkg.id}`, "DELETE", undefined, adminCookie),
    409,
  );
  assert.equal(
    (await app.request(media.url, { headers: { Cookie: customerCookie } }))
      .status,
    200,
  );
  await read(
    await call(
      `/admin/packages/${pkg.id}`,
      "PATCH",
      {
        ...content,
        name: "Renamed after sending",
        price: { kind: "fixed", currency: "PHP", amountMinor: 500000 },
        galleryMediaIds: [],
        expectedUpdatedAt: pkg.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  await cleanupStaleCatalogMediaService(db);
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM media_assets WHERE id=$1",
        [media.id],
      )
    ).rows[0].count,
    0,
  );

  for (const cookie of [customerCookie, adminCookie])
    assert.equal(
      (await app.request(media.url, { headers: { Cookie: cookie } })).status,
      404,
    );

  const history = (
    await read(
      await call(
        `/booking-requests/${booking.id}/quotations?eventDayId=${dayId}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).quotations;
  assert.equal(history[0].id, sent.id);
  assert.equal(history[0].totalAmountMinor, sent.totalAmountMinor);

  const sentDay = history[0].days.find(
    (day: { eventDayId: string }) => day.eventDayId === dayId,
  );

  assert.equal(sentDay.items[0].name, pkg.name);
  assert.equal(sentDay.items[0].fixedPriceMinor, sent.items[0].fixedPriceMinor);
  await read(
    await call(
      `/booking-requests/${booking.id}/quotations?eventDayId=${dayId}`,
      "GET",
      undefined,
      otherCustomerCookie,
    ),
    404,
  );
});

test("package inclusions hydrate services and protect them from removal", async () => {
  const serviceInput = {
    name: `Included service ${randomUUID()}`,
    description: "Actual description",
    ...servicePricing,
  };
  const service = await createService(serviceInput);
  const content = {
    ...data,
    name: `Including package ${randomUUID()}`,
    services: [packageService(service)],
  };
  await read(
    await call("/admin/packages", "POST", content, customerCookie),
    403,
  );
  const pkg = await read(
    await call("/admin/packages", "POST", content, adminCookie),
    201,
  );

  const inclusion = async () =>
    (await read(await call(`/packages/${pkg.id}`), 200)).services[0];

  assert.equal((await inclusion()).name, serviceInput.name);
  assert.equal((await inclusion()).imageUrl, null);
  await read(
    await call(
      `/admin/services/${service.id}`,
      "PATCH",
      {
        ...serviceInput,
        name: `${serviceInput.name} renamed`,
        expectedUpdatedAt: service.updatedAt,
        confirmedPackageIds: [pkg.id],
      },
      adminCookie,
    ),
    200,
  );
  assert.equal((await inclusion()).name, serviceInput.name);

  const remove = () =>
    call(
      `/admin/services/${service.id.toUpperCase()}`,
      "DELETE",
      undefined,
      adminCookie,
    );

  const archive = () =>
    call(
      `/admin/services/${service.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    );

  await read(await archive(), 409);
  assert.match((await read(await remove(), 409)).error, /referenced services/i);

  // An archived package still names the service, so it cannot be deleted.
  await read(
    await call(
      `/admin/packages/${pkg.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    200,
  );
  await read(await archive(), 200);
  assert.match((await read(await remove(), 409)).error, /referenced services/i);
  await read(
    await call(`/admin/packages/${pkg.id}`, "DELETE", undefined, adminCookie),
    204,
  );
  await read(await remove(), 409);
});

test("only dedicated thumbnails override defaults across catalog reads and inclusions", async () => {
  for (const kind of ["packages", "services"] as const) {
    const content = {
      ...(kind === "packages"
        ? data
        : {
            description: "A service without a cover",
            ...servicePricing,
          }),
      name: `Thumbnail policy ${kind} ${randomUUID()}`,
    };
    let saved = await read(
      await call(`/admin/${kind}`, "POST", content, adminCookie),
      201,
    );
    const owner =
      kind === "services"
        ? await read(
            await call(
              "/admin/packages",
              "POST",
              {
                ...data,
                name: `Thumbnail reference ${randomUUID()}`,
                services: [packageService(saved)],
              },
              adminCookie,
            ),
            201,
          )
        : undefined;

    const verify = async (expected: string | null) => {
      assert.equal(saved.imageUrl, expected);

      for (const cookie of [undefined, customerCookie, adminCookie]) {
        const detail = await read(
          await call(`/${kind}/${saved.id}`, "GET", undefined, cookie),
          200,
        );
        assert.equal(detail.imageUrl, expected);
        const page = await read(
          await call(`/${kind}?limit=15`, "GET", undefined, cookie),
          200,
        );
        assert.equal(
          page[kind].find((item: { id: string }) => item.id === saved.id)
            ?.imageUrl,
          expected,
        );

        if (owner) {
          const linked = await read(
            await call(`/packages/${owner.id}`, "GET", undefined, cookie),
            200,
          );
          assert.equal(linked.services[0].imageUrl, expected);
        }
      }

      const adminDetail = await read(
        await call(`/admin/${kind}/${saved.id}`, "GET", undefined, adminCookie),
        200,
      );
      assert.equal(adminDetail.imageUrl, expected);
      const adminPage = await read(
        await call(`/admin/${kind}?limit=15`, "GET", undefined, adminCookie),
        200,
      );
      assert.equal(
        adminPage[kind].find((item: { id: string }) => item.id === saved.id)
          ?.imageUrl,
        expected,
      );
    };

    await verify(null);

    for (const state of ["set", "replace", "remove"] as const) {
      const thumbnail =
        state === "remove"
          ? null
          : await read(
              await uploadCatalogMedia(
                new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]),
                "image/png",
              ),
              201,
            );
      saved = await read(
        await call(
          `/admin/${kind}/${saved.id}`,
          "PATCH",
          {
            ...content,
            thumbnailMediaId: thumbnail?.id ?? null,
            expectedUpdatedAt: saved.updatedAt,
            ...(owner ? { confirmedPackageIds: [owner.id] } : {}),
          },
          adminCookie,
        ),
        200,
      );
      await verify(thumbnail?.url ?? null);
    }
  }
});

test("catalog title conflicts preserve names, slugs, and unchanged-title edits", async () => {
  const name = `Café title ${randomUUID()}`;

  for (const kind of ["packages", "services"] as const) {
    const content =
      kind === "packages"
        ? { ...data, name }
        : {
            name,
            description: "Title validation",
            ...servicePricing,
          };
    const created = await read(
      await call(`/admin/${kind}`, "POST", content, adminCookie),
      201,
    );

    for (const conflictingName of [
      name.toUpperCase(),
      name.replace("Café", "Cafe"),
    ]) {
      await read(
        await call(
          `/admin/${kind}`,
          "POST",
          { ...content, name: conflictingName },
          adminCookie,
        ),
        409,
      );
    }

    const unchanged = await read(
      await call(
        `/admin/${kind}/${created.id}`,
        "PATCH",
        {
          ...content,
          expectedUpdatedAt: created.updatedAt,
        },
        adminCookie,
      ),
      200,
    );
    assert.equal(unchanged.slug, created.slug);
    const other = await read(
      await call(
        `/admin/${kind}`,
        "POST",
        { ...content, name: `${name} other` },
        adminCookie,
      ),
      201,
    );

    for (const conflictingName of [
      name.toUpperCase(),
      name.replace("Café", "Cafe"),
    ]) {
      await read(
        await call(
          `/admin/${kind}/${other.id}`,
          "PATCH",
          {
            ...content,
            name: conflictingName,
            expectedUpdatedAt: other.updatedAt,
          },
          adminCookie,
        ),
        409,
      );
    }

    const preserved = await read(
      await call(`/admin/${kind}/${other.id}`, "GET", undefined, adminCookie),
      200,
    );
    assert.equal(preserved.name, other.name);
    assert.equal(preserved.slug, other.slug);
    assert.equal(preserved.updatedAt, other.updatedAt);
  }
});

test("selected and quoted services cannot be deleted", async () => {
  const makeService = async (name: string) =>
    createService({
      name: `${name} ${randomUUID()}`,
      description: "Actual catalog description",
    });

  const extra = await makeService("Add-on");
  const hourly = await makeService("Offered add-on");
  const pkg = await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        name: `Service selections ${randomUUID()}`,
        durationMinutes: 120,
      },
      adminCookie,
    ),
    201,
  );
  const booking = (
    await read(
      await call(
        "/booking-requests",
        "POST",
        {
          submissionKey: randomUUID(),
          eventType: "Wedding",
          requestedDays: [
            {
              date: "2099-01-02",
              startsAt: "2099-01-02T08:00:00Z",
              endsAt: "2099-01-02T10:00:00Z",
              guestCount: 50,
              packageId: pkg.id,
              services: [
                {
                  serviceId: extra.id,
                  requestedHours: 5,
                  notes: "Please arrive early",
                },
                { serviceId: hourly.id, requestedHours: 2 },
              ],
            },
          ],
          timeZone: "Asia/Manila",
          contactName: "Customer",
          phoneNumber: "09123456789",
        },
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
  const dayId = booking.eventDays[0].id;
  // Selected daily services prevent deletion, even before a quotation exists.
  assert.equal(
    (
      await call(
        `/admin/services/${extra.id}`,
        "DELETE",
        undefined,
        adminCookie,
      )
    ).status,
    409,
  );
  await saveDaySelections(booking, dayId, {
    services: [{ serviceId: hourly.id, requestedHours: 2 }],
  });
  assert.equal(
    (
      await call(
        `/admin/services/${extra.id}`,
        "DELETE",
        undefined,
        adminCookie,
      )
    ).status,
    204,
  );

  // A sent quotation keeps its service reference after the day selection is removed.
  const quote = await sendDayQuotation(booking.id, dayId);
  assert.ok(
    quote.items.some(
      (item: { serviceId: string | null }) => item.serviceId === hourly.id,
    ),
  );
  await saveDaySelections(booking, dayId, { services: [] });
  assert.equal(
    (
      await call(
        `/admin/services/${hourly.id}`,
        "DELETE",
        undefined,
        adminCookie,
      )
    ).status,
    409,
  );
  const reloaded = (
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
  assert.deepEqual(reloaded.eventDays[0].services, []);
  const historical = (
    await read(
      await call(
        `/booking-requests/${booking.id}/quotations?eventDayId=${dayId}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).quotations;
  assert.equal(historical[0].id, quote.id);
  assert.ok(
    historical[0].days
      .find((day: { eventDayId: string }) => day.eventDayId === dayId)
      .items.some(
        (item: { serviceId: string | null }) => item.serviceId === hourly.id,
      ),
  );
});

async function createPackage(services: object[]) {
  return read(
    await call(
      "/admin/packages",
      "POST",
      { ...data, name: `Config ${randomUUID()}`, services },
      adminCookie,
    ),
    201,
  );
}

async function adminPackage(id: string) {
  return read(
    await call(`/admin/packages/${id}`, "GET", undefined, adminCookie),
    200,
  );
}

async function patchPackage(
  pkg: { id: string; name: string; updatedAt: string },
  services: object[] | undefined,
  status: number,
  changes: object = {},
) {
  return read(
    await call(
      `/admin/packages/${pkg.id}`,
      "PATCH",
      {
        ...data,
        name: pkg.name,
        expectedUpdatedAt: pkg.updatedAt,
        ...changes,
        ...(services ? { services } : {}),
      },
      adminCookie,
    ),
    status,
  );
}

async function patchService(id: string, body: object, status: number) {
  return read(
    await call(`/admin/services/${id}`, "PATCH", body, adminCookie),
    status,
  );
}

const guestService = {
  description: "Coverage",
  pricingMode: "base_excess",
  basePriceMinor: 50000,
  includedPax: 50,
  extraPaxRateMinor: 10000,
};

const versionCount = async (serviceId: string) =>
  (
    await pool.query(
      "select count(*)::int as count from service_versions where service_id=$1",
      [serviceId],
    )
  ).rows[0].count;

const pinnedRows = async (packageId: string) =>
  (
    await pool.query(
      `select v.version_no, ps.use_standalone_config, ps.extra_pax_rate_minor
       from packages p
       join package_version_services ps on ps.package_version_id=p.current_version_id
       join service_versions v on v.id=ps.service_version_id
       where p.id=$1`,
      [packageId],
    )
  ).rows;

test("a service save proceeds when the confirmed package is no longer affected", async () => {
  const input = { ...guestService, name: `Empty alert ${randomUUID()}` };
  const service = await createService(input);
  const pkg = await createPackage([packageService(service)]);
  const change = {
    ...input,
    extraPaxRateMinor: 12000,
    expectedUpdatedAt: service.updatedAt,
  };
  const alert = await patchService(service.id, change, 409);
  assert.deepEqual(alert.packages, [{ id: pkg.id, name: pkg.name }]);
  await read(
    await call(
      `/admin/packages/${pkg.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    200,
  );
  await patchService(
    service.id,
    { ...change, confirmedPackageIds: [pkg.id] },
    200,
  );
  assert.equal(await versionCount(service.id), 2);
});

test("A1 A3 A4 A9 A10: a service save confirms the packages that follow it", async () => {
  const item = {
    id: "prints",
    label: "Print set",
    unit: "item",
    priceMinor: 125000,
  };
  const revisedItem = { ...item, label: "Deluxe prints", priceMinor: 175000 };
  const input = {
    ...guestService,
    name: `Alert ${randomUUID()}`,
    addons: [item],
  };
  const service = await createService(input);
  const checked = await createPackage([packageService(service)]);
  const own = await createPackage([
    {
      ...packageService(service),
      ...ownSettings,
      includedPax: 50,
      allowExtraGuests: true,
      extraPaxRateMinor: 8000,
    },
  ]);
  const change = {
    ...input,
    extraPaxRateMinor: 12000,
    addons: [revisedItem],
    expectedUpdatedAt: service.updatedAt,
  };

  const alert = await patchService(service.id, change, 409);
  assert.equal(alert.code, "PACKAGES_AFFECTED");
  assert.deepEqual(alert.packages, [{ id: checked.id, name: checked.name }]);
  assert.equal(await versionCount(service.id), 1);

  const second = await createPackage([packageService(service)]);
  const stale = await patchService(
    service.id,
    { ...change, confirmedPackageIds: [checked.id] },
    409,
  );
  assert.deepEqual(
    new Set(stale.packages.map(({ id }: { id: string }) => id)),
    new Set([checked.id, second.id]),
  );
  assert.equal(await versionCount(service.id), 1);

  const confirmed = {
    ...change,
    confirmedPackageIds: [second.id, checked.id],
  };
  const saved = await patchService(service.id, confirmed, 200);
  assert.equal(await versionCount(service.id), 2);
  assert.match(
    (await patchService(service.id, confirmed, 409)).error,
    /Service changed/,
  );

  // A3: saving only the price keeps the pinned version.
  const repriced = await patchPackage(checked, undefined, 200, {
    price: { ...data.price, amountMinor: data.price.amountMinor + 100 },
  });
  assert.deepEqual(await pinnedRows(checked.id), [
    { version_no: 1, use_standalone_config: true, extra_pax_rate_minor: null },
  ]);
  const [row] = repriced.services;
  assert.equal(row.versionNumber, 1);
  assert.equal(row.standalone.extraPaxRateMinor, 10000);
  assert.equal(row.latest.versionNumber, 2);
  assert.equal(row.latest.standalone.extraPaxRateMinor, 12000);
  assert.deepEqual(row.addons, [item]);
  assert.deepEqual(row.latest.addons, [revisedItem]);
  assert.match(
    (await patchPackage(checked, undefined, 409)).error,
    /Package changed/,
  );

  const published = await read(await call(`/packages/${checked.id}`), 200);

  for (const key of ["serviceVersionId", "versionNumber", "latest"])
    assert.equal(key in published.services[0], false, key);

  assert.equal(published.services[0].standalone.extraPaxRateMinor, 10000);

  assert.match(
    (
      await patchPackage(
        repriced,
        [{ ...packageService(service), serviceVersionId: randomUUID() }],
        409,
      )
    ).error,
    /Service changed/,
  );

  // A4: "Update to v2" names the latest version.
  const updated = await patchPackage(
    repriced,
    [
      {
        ...packageService(service),
        serviceVersionId: saved.serviceVersionId,
      },
    ],
    200,
  );
  assert.equal(updated.services[0].latest, null);
  assert.equal((await pinnedRows(checked.id))[0].version_no, 2);
  assert.equal((await pinnedRows(own.id))[0].extra_pax_rate_minor, "8000");
});

test("A5 A6: own settings never follow the service and need no alert", async () => {
  const input = { ...guestService, name: `Own ${randomUUID()}` };
  const service = await createService(input);
  const full = {
    ...packageService(service),
    ...ownSettings,
    addPriceMinor: 300_000,
    includedPax: 50,
    allowExtraGuests: true,
    extraPaxRateMinor: 50_000,
    includedMinutes: 300,
    allowExtraHours: true,
    extraHourRateMinor: 1_000_000,
  };

  const blank = await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        name: `Blank ${randomUUID()}`,
        services: [{ ...full, extraPaxRateMinor: null }],
      },
      adminCookie,
    ),
    400,
  );
  assert.ok(blank.fieldErrors[`services.${service.id}.extraPaxRateMinor`]);
  const off = await createPackage([
    { ...full, allowExtraGuests: false, extraPaxRateMinor: null },
  ]);
  assert.equal(off.services[0].allowExtraGuests, false);

  // A6b: every value saves and reloads.
  const pkg = await createPackage([full]);
  const [reloaded] = (await adminPackage(pkg.id)).services;

  for (const [key, value] of Object.entries(full))
    if (key !== "serviceVersionId") assert.equal(reloaded[key], value, key);

  await patchService(
    service.id,
    {
      ...input,
      extraPaxRateMinor: 12000,
      expectedUpdatedAt: service.updatedAt,
    },
    200,
  );
  assert.equal(
    (await adminPackage(pkg.id)).services[0].extraPaxRateMinor,
    50_000,
  );
});

test("A6c A6d: a Rate only service keeps the package's own rate", async () => {
  const input = {
    name: `Per guest ${randomUUID()}`,
    description: "Coverage",
    pricingMode: "rate",
    rateUnit: "pax",
    basePriceMinor: 30000,
  };
  const service = await createService(input);
  const own = {
    ...packageService(service),
    ...ownSettings,
    extraPaxRateMinor: 30000,
    includedPax: 50,
    allowExtraGuests: true,
  };

  for (const [row, field] of [
    [packageService(service), "useStandaloneConfig"],
    [{ ...own, includedPax: null }, "includedPax"],
  ] as const) {
    const refused = await read(
      await call(
        "/admin/packages",
        "POST",
        { ...data, name: `Refused ${randomUUID()}`, services: [row] },
        adminCookie,
      ),
      400,
    );
    assert.ok(refused.fieldErrors[`services.${service.id}.${field}`], field);
  }

  const pkg = await createPackage([own]);
  await patchService(
    service.id,
    { ...input, basePriceMinor: 35000, expectedUpdatedAt: service.updatedAt },
    200,
  );
  assert.equal(
    (await adminPackage(pkg.id)).services[0].extraPaxRateMinor,
    30000,
  );
});

test("database checks reject rows that mix the two modes", async () => {
  const service = await createService({
    ...guestService,
    name: `Checks ${randomUUID()}`,
  });
  const pkg = await createPackage([]);
  const target = (
    await pool.query(
      "select organizer_id, current_version_id from packages where id=$1",
      [pkg.id],
    )
  ).rows[0];
  const own = { use_standalone_config: false, base_price_minor: 0 };

  for (const [constraint, columns] of [
    ["add_price", { use_standalone_config: true, add_price_minor: -1 }],
    [
      "valid_custom",
      { ...own, pricing_mode: "rate", rate_unit: "pax", included_pax: 30 },
    ],
    [
      "valid_custom",
      { ...own, pricing_mode: "base_excess", base_price_minor: 500 },
    ],
    ["standalone", { use_standalone_config: true, included_pax: 5 }],
    ["own_price", { use_standalone_config: false }],
    ["rate_unit", { ...own, pricing_mode: "fixed", rate_unit: "pax" }],
    ["fixed", { ...own, pricing_mode: "fixed", included_pax: 5 }],
    [
      "base_excess",
      { ...own, pricing_mode: "base_excess", allow_extra_guests: true },
    ],
    ["rate_only", { ...own, pricing_mode: "rate", rate_unit: "pax" }],
  ] as const) {
    const values = {
      organizer_id: target.organizer_id,
      package_id: pkg.id,
      package_version_id: target.current_version_id,
      service_id: service.id,
      service_version_id: service.serviceVersionId,
      ...columns,
    };
    await assert.rejects(
      pool.query(
        `insert into package_version_services (${Object.keys(values).join()}) values (${Object.keys(values).map((_, i) => `$${i + 1}`)})`,
        Object.values(values),
      ),
      { constraint: `package_version_services_${constraint}_check` },
    );
  }
});

test("catalog saves venue options and service extras with capacity checks", async () => {
  const suffix = randomUUID();
  const first = await insertVenueFixture(db, {
    organizer_id: testOrganizerId,
    name: `Venue A ${suffix}`,
    description: "Venue A",
    location: "Manila",
    slug: `venue-a-${suffix}`,
    max_guests: 100,
  });
  const second = await insertVenueFixture(db, {
    organizer_id: testOrganizerId,
    name: `Venue B ${suffix}`,
    description: "Venue B",
    location: "Manila",
    slug: `venue-b-${suffix}`,
    max_guests: 120,
  });
  const small = await insertVenueFixture(db, {
    organizer_id: testOrganizerId,
    name: `Small ${suffix}`,
    description: "Small venue",
    location: "Manila",
    slug: `small-${suffix}`,
    max_guests: 49,
  });
  const contents = {
    inclusions: [{ type: "note", text: "Setup included" }],
    exclusions: ["Drinks"],
  };
  const addons = [
    { id: "fountain", label: "Fountain", unit: "item", priceMinor: 300000 },
  ];
  const serviceInput = {
    name: `Catering ${suffix}`,
    description: "Catering",
    pricingMode: "fixed",
    basePriceMinor: 10000,
    contents,
    addons,
  };
  const createdService = await read(
    await call("/admin/services", "POST", serviceInput, adminCookie),
    201,
  );
  const service = await read(
    await call(
      `/admin/services/${createdService.id}`,
      "PATCH",
      { ...serviceInput, expectedUpdatedAt: createdService.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(service.contents, contents);
  assert.deepEqual(service.addons, addons);
  const reopenedService = await read(
    await call(`/admin/services/${service.id}`, "GET", undefined, adminCookie),
    200,
  );
  assert.deepEqual(reopenedService.contents, contents);
  assert.deepEqual(reopenedService.addons, addons);

  const input = {
    ...data,
    name: `Options ${suffix}`,
    maxGuests: 50,
    venueIds: [first.id, second.id],
    services: [packageService(service)],
  };
  const pkg = await read(
    await call("/admin/packages", "POST", input, adminCookie),
    201,
  );
  assert.deepEqual(pkg.venueIds, [first.id, second.id]);
  assert.equal(pkg.venueId, first.id);
  assert.deepEqual(pkg.services[0].addons, addons);

  const links = async () =>
    (
      await pool.query(
        `select pvv.venue_id, pvv.sort_order from packages p join package_version_venues pvv on pvv.package_version_id = p.current_version_id where p.id = $1 order by pvv.sort_order`,
        [pkg.id],
      )
    ).rows;

  assert.deepEqual(
    (await links()).map((row: { venue_id: string }) => row.venue_id),
    [first.id, second.id],
  );
  const detail = await read(await call(`/packages/${pkg.id}`), 200);
  assert.deepEqual(
    detail.details.venues.map((venue: { id: string }) => venue.id),
    [first.id, second.id],
  );
  assert.equal(detail.details.venues[0].maxGuests, 100);

  await read(
    await call(
      `/admin/packages/${pkg.id}`,
      "PATCH",
      { ...input, maxGuests: 101, expectedUpdatedAt: pkg.updatedAt },
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      `/admin/packages/${pkg.id}`,
      "PATCH",
      { ...input, venueIds: [small.id], expectedUpdatedAt: pkg.updatedAt },
      adminCookie,
    ),
    400,
  );
  assert.deepEqual(
    (await links()).map((row: { venue_id: string }) => row.venue_id),
    [first.id, second.id],
  );
  const firstAdmin = await read(
    await call(`/admin/venues/${first.id}`, "GET", undefined, adminCookie),
    200,
  );
  await read(
    await call(
      `/admin/venues/${first.id}`,
      "PUT",
      {
        name: first.name,
        description: first.description,
        location: first.location,
        maxGuests: 49,
        published: false,
        expectedUpdatedAt: firstAdmin.updatedAt,
      },
      adminCookie,
    ),
    400,
  );
  const unchanged = await read(
    await call(`/admin/venues/${first.id}`, "GET", undefined, adminCookie),
    200,
  );
  assert.equal(unchanged.maxGuests, 100);

  const updated = await read(
    await call(
      `/admin/packages/${pkg.id}`,
      "PATCH",
      {
        ...input,
        venueIds: [second.id],
        expectedUpdatedAt: pkg.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(updated.venueIds, [second.id]);
  assert.equal(updated.venueId, second.id);
  const cleared = await read(
    await call(
      `/admin/packages/${pkg.id}`,
      "PATCH",
      {
        ...input,
        venueIds: [],
        expectedUpdatedAt: updated.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(cleared.venueIds, []);
  assert.equal(cleared.venueId, null);
  assert.equal((await links()).length, 0);
});

test("organizer venues isolate records and photos across draft, publish, and edit", async () => {
  const organizers = await db
    .insertInto("organizers")
    .values([
      {
        name: "Venue Organizer A",
        slug: "venue-organizer-a",
        published_at: new Date(),
      },
      {
        name: "Venue Organizer B",
        slug: "venue-organizer-b",
        published_at: new Date(),
      },
    ])
    .returning(["id", "slug"])
    .execute();

  for (const { id } of organizers)
    await activateOrganizerSubscription(pool, id);

  const [first, second] = organizers;
  assert.ok(first && second);

  async function organizerSession(organizerId: string) {
    const token = randomUUID();
    const actor = await db
      .insertInto("users")
      .values({
        email: `${token}@example.test`,
        password_hash: "unused",
        role: "admin",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("organizer_memberships")
      .values({
        organizer_id: organizerId,
        user_id: actor.id,
        role: "admin",
      })
      .execute();
    await db
      .insertInto("sessions")
      .values({
        user_id: actor.id,
        token_hash: hashSessionToken(token),
        expires_at: new Date(Date.now() + 3600000),
      })
      .execute();

    return `em_session=${token}`;
  }

  const firstAdmin = await organizerSession(first.id);
  const secondEditor = await organizerSession(first.id);
  const otherAdmin = await organizerSession(second.id);
  const draft = {
    name: "Garden venue",
    description: "Garden and covered dining room",
    location: "Cavite",
    maxGuests: 120,
    published: false,
  };

  const storefront = (slug: string) => `/organizers/${slug}/catalog`;

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const thumbnail = await read(
    await uploadCatalogMedia(png, "image/png", firstAdmin),
    201,
  );
  // Showcases can still own videos, which a venue must not accept.
  const video = (
    await pool.query(
      `INSERT INTO media_assets(organizer_id,kind,source,storage_key,mime_type,byte_size,created_by)
       SELECT organizer_id,'video','upload',$2,'video/mp4',20,created_by
       FROM media_assets WHERE id=$1 RETURNING id`,
      [thumbnail.id, `pending/${randomUUID()}.mp4`],
    )
  ).rows[0];
  const withThumbnail = { ...draft, thumbnailMediaId: thumbnail.id };

  for (const thumbnailMediaId of [undefined, null, video.id, randomUUID()]) {
    await read(
      await call(
        "/admin/venues",
        "POST",
        { ...draft, thumbnailMediaId },
        firstAdmin,
      ),
      400,
    );
  }

  await read(
    await call("/admin/venues", "POST", withThumbnail, otherAdmin),
    400,
  );
  await read(
    await call("/admin/venues", "POST", withThumbnail, secondEditor),
    400,
  );
  const created = await read(
    await call("/admin/venues", "POST", withThumbnail, firstAdmin),
    201,
  );
  assert.equal(created.locationPin, null);
  assert.equal(created.fixedPricePesos, null);

  for (const fixedPricePesos of [0, -1, 1.5, 2147483648]) {
    await read(
      await call(
        "/admin/venues",
        "POST",
        { ...withThumbnail, fixedPricePesos },
        firstAdmin,
      ),
      400,
    );
  }

  const detail = `${storefront(first.slug)}/venues/${created.slug}`;
  const adminDetail = `/admin/venues/${created.id}`;

  const lookup = "/admin/venues/lookup";
  const query = { address: "Cavite" };
  await read(await call(lookup, "POST", query), 401);
  await read(await call(lookup, "POST", query, customerCookie), 403);
  await read(await call(lookup, "POST", { address: " " }, firstAdmin), 400);
  await read(await call(lookup, "POST", query, firstAdmin), 503);
  const storageFetch = globalThis.fetch;

  try {
    setTestConfig({ GEOAPIFY_API_KEY: "fixture" });
    globalThis.fetch = async () =>
      Response.json({
        features: [{ geometry: { coordinates: [120.9687, 14.1168] } }],
      });
    assert.deepEqual(
      await read(await call(lookup, "POST", query, firstAdmin), 200),
      {
        pin: { latitude: 14.1168, longitude: 120.9687 },
      },
    );
  } finally {
    setTestConfig({ GEOAPIFY_API_KEY: undefined });
    globalThis.fetch = storageFetch;
  }

  await read(await call("/admin/venues"), 401);
  await read(
    await call("/admin/venues", "GET", undefined, customerCookie),
    403,
  );
  const ownVenue = await read(
    await call(adminDetail, "GET", undefined, firstAdmin),
    200,
  );
  assert.equal(ownVenue.id, created.id);
  assert.equal(ownVenue.imageUrl, thumbnail.url);
  assert.equal(ownVenue.publishedAt, null);
  await read(await call(adminDetail, "GET", undefined, otherAdmin), 404);
  await read(await call(detail), 404);
  await read(
    await app.request("/v1/admin/venues", {
      headers: { Cookie: firstAdmin, "X-Organizer-Slug": second.slug },
    }),
    403,
  );

  const ownPhoto = await read(
    await uploadCatalogMedia(png, "image/png", firstAdmin),
    201,
  );
  const otherPhoto = await read(
    await uploadCatalogMedia(png, "image/png", otherAdmin),
    201,
  );

  const edit = { ...draft, expectedUpdatedAt: created.updatedAt };
  await read(
    await call(
      adminDetail,
      "PUT",
      { ...edit, thumbnailMediaId: otherPhoto.id },
      firstAdmin,
    ),
    400,
  );
  await read(
    await call(
      adminDetail,
      "PUT",
      { ...edit, galleryMediaIds: [otherPhoto.id] },
      firstAdmin,
    ),
    400,
  );
  await read(
    await call(
      adminDetail,
      "PUT",
      { ...edit, galleryMediaIds: [video.id] },
      firstAdmin,
    ),
    400,
  );
  await read(
    await call(
      adminDetail,
      "PUT",
      { ...edit, published: true, thumbnailMediaId: video.id },
      firstAdmin,
    ),
    400,
  );
  const saved = await read(
    await call(
      adminDetail,
      "PUT",
      { ...edit, fixedPricePesos: 12500, galleryMediaIds: [ownPhoto.id] },
      firstAdmin,
    ),
    200,
  );
  assert.equal(saved.fixedPricePesos, 12500);
  assert.equal(saved.imageUrl, thumbnail.url);
  assert.equal(saved.publishedAt, null);
  await read(await call(detail), 404);
  await read(await call(`/catalog-media/${ownPhoto.id}`), 404);
  await read(
    await call(`/catalog-media/${ownPhoto.id}`, "GET", undefined, otherAdmin),
    404,
  );
  assert.equal(
    (
      await call(
        `/catalog-media/${ownPhoto.id}`,
        "GET",
        undefined,
        secondEditor,
      )
    ).status,
    200,
  );

  await read(await call(adminDetail, "PUT", edit, firstAdmin), 409);
  const locationPin = { latitude: 14.1168, longitude: 120.9687 };
  const publishedChange = {
    ...edit,
    published: true,
    locationPin,
    locationConfirmed: true,
    expectedUpdatedAt: saved.updatedAt,
  };

  for (const invalid of [
    { locationPin: null, locationConfirmed: undefined },
    { locationConfirmed: undefined },
    { location: null },
    { locationPin: { latitude: 14.1 } },
    { locationPin: { ...locationPin, latitude: 91 } },
    { locationPin: { ...locationPin, longitude: -181 } },
  ]) {
    await read(
      await call(
        adminDetail,
        "PUT",
        { ...publishedChange, ...invalid },
        firstAdmin,
      ),
      400,
    );
  }

  await read(
    await call(adminDetail, "PUT", publishedChange, customerCookie),
    403,
  );
  await read(await call(adminDetail, "PUT", publishedChange, otherAdmin), 404);
  const published = await read(
    await call(adminDetail, "PUT", publishedChange, secondEditor),
    200,
  );
  assert.equal(published.fixedPricePesos, 12500);
  assert.deepEqual(published.locationPin, locationPin);

  for (const change of [
    { location: "Different entrance", locationConfirmed: undefined },
    {
      location: "Different entrance",
      locationPin: null,
      locationConfirmed: undefined,
      published: false,
    },
    {
      locationPin: { ...locationPin, latitude: 14.2 },
      locationConfirmed: undefined,
    },
  ]) {
    await read(
      await call(
        adminDetail,
        "PUT",
        {
          ...publishedChange,
          ...change,
          expectedUpdatedAt: published.updatedAt,
        },
        firstAdmin,
      ),
      400,
    );
  }

  const reopened = await read(
    await call(adminDetail, "GET", undefined, firstAdmin),
    200,
  );
  assert.equal(reopened.location, "Cavite");
  assert.deepEqual(reopened.locationPin, locationPin);
  const listed = await read(await call(detail), 200);
  assert.equal(listed.pricePesos, 12500);
  assert.equal(listed.location, "Cavite");
  assert.deepEqual(listed.venueDetails.locationPin, locationPin);
  assert.equal(listed.maxGuests, 120);
  assert.equal(listed.gallery[0].url, ownPhoto.url);

  const galleryPhoto = await call(`/catalog-media/${ownPhoto.id}`);
  assert.equal(galleryPhoto.status, 200);
  assert.deepEqual(new Uint8Array(await galleryPhoto.arrayBuffer()), png);
  assert.equal(
    (await mediaStorageRecord(ownPhoto.id)).storage_key,
    `venues/${created.id}/images/${ownPhoto.id}.png`,
  );

  const firstCatalog = await read(await call(storefront(first.slug)), 200);
  assert.equal(firstCatalog.items[0].id, created.id);
  assert.equal(firstCatalog.items[0].pricePesos, 12500);
  const adminList = await read(
    await call("/admin/venues", "GET", undefined, firstAdmin),
    200,
  );
  assert.equal(adminList.venues[0].fixedPricePesos, 12500);
  assert.deepEqual(adminList.venues[0].locationPin, locationPin);
  const secondCatalog = await read(await call(storefront(second.slug)), 200);
  assert.deepEqual(secondCatalog.items, []);
  await read(
    await call(`${storefront(second.slug)}/venues/${created.slug}`),
    404,
  );
  assert.equal(firstCatalog.items[0].imageUrl, thumbnail.url);
  assert.equal((await call(`/catalog-media/${thumbnail.id}`)).status, 200);
  await read(
    await call(
      "/admin/venues",
      "POST",
      {
        ...draft,
        thumbnailMediaId: otherPhoto.id,
        galleryMediaIds: [otherPhoto.id],
      },
      otherAdmin,
    ),
    201,
  );
  const adminCatalog = await read(
    await call("/admin/organizer-catalog", "GET", undefined, otherAdmin),
    200,
  );
  assert.equal(adminCatalog.items.length, 1);
  assert.equal(adminCatalog.items[0].publishedAt, null);
  assert.equal(adminCatalog.items[0].imageUrl, otherPhoto.url);

  const revisedPin = { latitude: 14.12, longitude: 120.97 };
  const corrected = {
    ...publishedChange,
    location: "Cavite, east gate",
    locationPin: revisedPin,
    expectedUpdatedAt: published.updatedAt,
  };
  const revised = await read(
    await call(adminDetail, "PUT", corrected, firstAdmin),
    200,
  );
  await read(await call(adminDetail, "PUT", publishedChange, firstAdmin), 409);
  const latest = await read(await call(detail), 200);
  assert.equal(latest.location, corrected.location);
  assert.deepEqual(latest.venueDetails.locationPin, revisedPin);

  const cleared = await read(
    await call(
      adminDetail,
      "PUT",
      {
        ...corrected,
        locationPin: undefined,
        locationConfirmed: undefined,
        fixedPricePesos: null,
        published: false,
        thumbnailMediaId: null,
        expectedUpdatedAt: revised.updatedAt,
      },
      firstAdmin,
    ),
    200,
  );
  assert.equal(cleared.fixedPricePesos, null);
  const reset = await read(
    await call(adminDetail, "GET", undefined, firstAdmin),
    200,
  );
  assert.equal(reset.fixedPricePesos, null);
  assert.equal(reset.location, corrected.location);
  assert.deepEqual(reset.locationPin, revisedPin);
  assert.equal(reset.imageUrl, null);
  assert.equal(reset.publishedAt, null);
  assert.equal(reset.gallery[0].url, ownPhoto.url);
  await read(await call(detail), 404);
  await read(await call(`/catalog-media/${ownPhoto.id}`), 404);
});

test("organizer catalog packages and services are organizer-membership scoped", async () => {
  const spec: any = await (await app.request("/openapi.json")).json();

  for (const path of [
    "/v1/admin/organizer-catalog/packages",
    "/v1/admin/organizer-catalog/packages/{id}",
    "/v1/admin/organizer-catalog/services",
    "/v1/admin/organizer-catalog/services/{id}",
  ])
    assert.ok(spec.paths[path], path);

  assert.ok(spec.paths["/v1/admin/organizer-catalog/packages/{id}"].put);
  assert.ok(spec.paths["/v1/admin/organizer-catalog/services/{id}"].put);

  const organizers = await db
    .insertInto("organizers")
    .values([
      {
        name: "Catalog Organizer A",
        slug: "catalog-organizer-a",
        published_at: new Date(),
      },
      {
        name: "Catalog Organizer B",
        slug: "catalog-organizer-b",
        published_at: new Date(),
      },
    ])
    .returning(["id", "slug"])
    .execute();

  for (const { id } of organizers)
    await activateOrganizerSubscription(pool, id);

  const [first, second] = organizers;
  assert.ok(first && second);

  async function organizerSession(
    organizerId: string,
    role: "admin" | "owner" = "admin",
    activated = true,
  ) {
    const token = randomUUID();
    const actor = await db
      .insertInto("users")
      .values({
        email: `${token}@example.test`,
        password_hash: "unused",
        role: "admin",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("organizer_memberships")
      .values({
        organizer_id: organizerId,
        user_id: actor.id,
        role,
        activated_at: role === "owner" && activated ? new Date() : null,
      })
      .execute();
    await db
      .insertInto("sessions")
      .values({
        user_id: actor.id,
        token_hash: hashSessionToken(token),
        expires_at: new Date(Date.now() + 3600000),
      })
      .execute();

    return `em_session=${token}`;
  }

  const firstAdmin = await organizerSession(first.id);
  const firstEditor = await organizerSession(first.id);
  const otherAdmin = await organizerSession(second.id);

  const organizerCall = (
    path: string,
    method: string,
    body: unknown,
    cookie?: string,
    slug?: string,
  ) =>
    app.request(`/v1${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(slug ? { "X-Organizer-Slug": slug } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);

  const upload = async (cookie: string, slug: string) =>
    read(await uploadCatalogMedia(png, "image/png", cookie, slug), 201);

  const firstThumb = await upload(firstAdmin, first.slug);
  const firstGalleryPhoto = await upload(firstAdmin, first.slug);
  const firstServicePhoto = await upload(firstAdmin, first.slug);
  const linkedPackageThumb = await upload(firstAdmin, first.slug);
  const firstEditorPhoto = await upload(firstEditor, first.slug);
  const secondPhoto = await upload(otherAdmin, second.slug);
  const secondServicePhoto = await upload(otherAdmin, second.slug);

  const inclusions = (service: Pinnable) => [packageService(service)];

  const packageBody = (
    name: string,
    thumbnailMediaId: string | null | undefined,
    galleryMediaIds: string[],
    services?: ReturnType<typeof inclusions>,
  ) => ({
    name,
    description: "Organizer catalog package",
    maxGuests: 60,
    price: { kind: "fixed", currency: "PHP", amountMinor: 250000 },
    galleryMediaIds,
    services,
    thumbnailMediaId,
  });

  const serviceBody = (
    name: string,
    media: { id: string } | null,
    galleryMediaIds = media ? [media.id] : [],
  ) => ({
    name,
    description: "Organizer catalog service",
    pricingMode: "base_excess",
    basePriceMinor: 120000,
    galleryMediaIds,
    thumbnailMediaId: media?.id ?? null,
  });

  const sharedPackageName = `Shared package ${randomUUID().slice(0, 8)}`;
  const packageGallery = [firstGalleryPhoto.id];

  const missingThumbnail = await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, null, packageGallery),
      firstAdmin,
      first.slug,
    ),
    400,
  );
  assert.match(missingThumbnail.error, /card thumbnail/);

  await read(
    await app.request("/v1/admin/organizer-catalog/packages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Organizer-Slug": first.slug,
      },
      body: JSON.stringify(
        packageBody(sharedPackageName, firstThumb.id, packageGallery),
      ),
    }),
    401,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, firstThumb.id, packageGallery),
      customerCookie,
      first.slug,
    ),
    403,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, firstThumb.id, packageGallery),
      firstAdmin,
      second.slug,
    ),
    403,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, secondPhoto.id, packageGallery),
      firstAdmin,
      first.slug,
    ),
    400,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, firstEditorPhoto.id, packageGallery),
      firstAdmin,
      first.slug,
    ),
    400,
  );

  const created = await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, firstThumb.id, packageGallery),
      firstAdmin,
      first.slug,
    ),
    201,
  );
  assert.equal(created.name, sharedPackageName);
  assert.equal(created.imageUrl, firstThumb.url);
  assert.equal(created.gallery[0].url, firstGalleryPhoto.url);
  const packageRow = (
    await pool.query(
      "SELECT p.organizer_id, v.published_at FROM packages p JOIN package_versions v ON v.id = p.current_version_id WHERE p.id=$1",
      [created.id],
    )
  ).rows[0];
  assert.equal(packageRow.organizer_id, first.id);
  assert.ok(packageRow.published_at);
  await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName.toUpperCase(), linkedPackageThumb.id, []),
      firstAdmin,
      first.slug,
    ),
    409,
  );

  const secondPackage = await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, secondPhoto.id, []),
      otherAdmin,
      second.slug,
    ),
    201,
  );
  assert.notEqual(secondPackage.id, created.id);
  assert.equal(
    (
      await pool.query("SELECT organizer_id FROM packages WHERE id=$1", [
        secondPackage.id,
      ])
    ).rows[0].organizer_id,
    second.id,
  );

  const ownPackage = await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "GET",
      undefined,
      firstAdmin,
      first.slug,
    ),
    200,
  );
  assert.equal(ownPackage.id, created.id);
  assert.equal(ownPackage.imageUrl, firstThumb.url);
  assert.equal(ownPackage.gallery.length, 1);
  await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "GET",
      undefined,
      otherAdmin,
      second.slug,
    ),
    404,
  );
  await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "GET",
      undefined,
      firstAdmin,
      second.slug,
    ),
    403,
  );
  await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "GET",
      undefined,
      customerCookie,
      first.slug,
    ),
    403,
  );
  await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${secondPackage.id}`,
      "GET",
      undefined,
      firstAdmin,
      first.slug,
    ),
    404,
  );

  const stalePackageEdit = {
    ...packageBody(sharedPackageName, firstThumb.id, packageGallery),
    expectedUpdatedAt: "2000-01-01T00:00:00.000Z",
  };
  await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "PUT",
      stalePackageEdit,
      firstAdmin,
      first.slug,
    ),
    409,
  );
  await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "PUT",
      { ...stalePackageEdit, expectedUpdatedAt: created.updatedAt },
      otherAdmin,
      second.slug,
    ),
    404,
  );
  await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "PUT",
      { ...stalePackageEdit, expectedUpdatedAt: created.updatedAt },
      firstAdmin,
      second.slug,
    ),
    403,
  );

  const updatedPackage = await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "PUT",
      {
        ...stalePackageEdit,
        name: `${sharedPackageName} renamed`,
        maxGuests: 80,
        price: { kind: "fixed", currency: "PHP", amountMinor: 300000 },
        expectedUpdatedAt: created.updatedAt,
      },
      firstAdmin,
      first.slug,
    ),
    200,
  );
  assert.equal(updatedPackage.id, created.id);
  assert.equal(updatedPackage.slug, created.slug);
  assert.equal(updatedPackage.name, `${sharedPackageName} renamed`);
  assert.equal(updatedPackage.maxGuests, 80);
  assert.equal(updatedPackage.price.amountMinor, 300000);
  assert.equal(updatedPackage.imageUrl, firstThumb.url);
  assert.equal(updatedPackage.gallery[0].url, firstGalleryPhoto.url);
  assert.notEqual(updatedPackage.updatedAt, created.updatedAt);
  assert.equal(
    (
      await pool.query("SELECT organizer_id FROM packages WHERE id=$1", [
        created.id,
      ])
    ).rows[0].organizer_id,
    first.id,
  );
  await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "PUT",
      { ...stalePackageEdit, expectedUpdatedAt: created.updatedAt },
      firstAdmin,
      first.slug,
    ),
    409,
  );

  const sharedServiceName = `Shared service ${randomUUID().slice(0, 8)}`;
  await read(
    await organizerCall(
      "/admin/organizer-catalog/services",
      "POST",
      serviceBody(sharedServiceName, null),
      firstAdmin,
      first.slug,
    ),
    400,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/services",
      "POST",
      serviceBody(sharedServiceName, secondServicePhoto),
      firstAdmin,
      first.slug,
    ),
    400,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/services",
      "POST",
      serviceBody(sharedServiceName, firstEditorPhoto),
      firstAdmin,
      first.slug,
    ),
    400,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/services",
      "POST",
      serviceBody(sharedServiceName, firstServicePhoto),
      customerCookie,
      first.slug,
    ),
    403,
  );

  const createdService = await read(
    await organizerCall(
      "/admin/organizer-catalog/services",
      "POST",
      serviceBody(sharedServiceName, firstServicePhoto),
      firstAdmin,
      first.slug,
    ),
    201,
  );
  assert.equal(createdService.name, sharedServiceName);
  assert.equal(createdService.imageUrl, firstServicePhoto.url);
  assert.equal(createdService.gallery[0].url, firstServicePhoto.url);
  assert.equal(
    (
      await pool.query("SELECT organizer_id FROM services WHERE id=$1", [
        createdService.id,
      ])
    ).rows[0].organizer_id,
    first.id,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/services",
      "POST",
      serviceBody(sharedServiceName.toUpperCase(), secondServicePhoto),
      firstAdmin,
      first.slug,
    ),
    409,
  );

  const secondService = await read(
    await organizerCall(
      "/admin/organizer-catalog/services",
      "POST",
      serviceBody(sharedServiceName, secondServicePhoto),
      otherAdmin,
      second.slug,
    ),
    201,
  );
  assert.equal(
    (
      await pool.query("SELECT organizer_id FROM services WHERE id=$1", [
        secondService.id,
      ])
    ).rows[0].organizer_id,
    second.id,
  );

  const ownService = await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${createdService.id}`,
      "GET",
      undefined,
      firstAdmin,
      first.slug,
    ),
    200,
  );
  assert.equal(ownService.id, createdService.id);
  assert.equal(ownService.imageUrl, firstServicePhoto.url);
  await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${createdService.id}`,
      "GET",
      undefined,
      otherAdmin,
      second.slug,
    ),
    404,
  );
  await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${createdService.id}`,
      "GET",
      undefined,
      firstAdmin,
      second.slug,
    ),
    403,
  );
  await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${secondService.id}`,
      "GET",
      undefined,
      firstAdmin,
      first.slug,
    ),
    404,
  );

  const crossTenantPackage = await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(
        `Cross-tenant reference ${randomUUID().slice(0, 8)}`,
        linkedPackageThumb.id,
        [],
        inclusions(secondService),
      ),
      firstAdmin,
      first.slug,
    ),
    400,
  );
  assert.match(crossTenantPackage.error, /unavailable/);

  const linkedPackage = await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(
        `Linked package ${randomUUID().slice(0, 8)}`,
        linkedPackageThumb.id,
        [],
        inclusions(createdService),
      ),
      firstAdmin,
      first.slug,
    ),
    201,
  );

  for (const [slug, status] of [
    [second.slug, 404],
    [first.slug, 403],
  ] as const) {
    const denied = await read(
      await organizerCall(
        `/admin/organizer-catalog/services/${createdService.id}`,
        "PUT",
        {
          ...serviceBody(sharedServiceName, firstServicePhoto),
          expectedUpdatedAt: createdService.updatedAt,
        },
        otherAdmin,
        slug,
      ),
      status,
    );
    assert.equal("packages" in denied, false);
    assert.doesNotMatch(JSON.stringify(denied), /Linked package/);
  }

  assert.equal(linkedPackage.services[0].serviceId, createdService.id);

  const staleServiceEdit = {
    ...serviceBody(sharedServiceName, firstServicePhoto),
    expectedUpdatedAt: "2000-01-01T00:00:00.000Z",
  };
  await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${createdService.id}`,
      "PUT",
      staleServiceEdit,
      firstAdmin,
      first.slug,
    ),
    409,
  );
  await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${createdService.id}`,
      "PUT",
      { ...staleServiceEdit, expectedUpdatedAt: createdService.updatedAt },
      otherAdmin,
      second.slug,
    ),
    404,
  );
  await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${createdService.id}`,
      "PUT",
      { ...staleServiceEdit, expectedUpdatedAt: createdService.updatedAt },
      firstAdmin,
      second.slug,
    ),
    403,
  );

  const updatedService = await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${createdService.id}`,
      "PUT",
      {
        ...serviceBody(`${sharedServiceName} renamed`, firstServicePhoto),
        basePriceMinor: 150000,
        expectedUpdatedAt: createdService.updatedAt,
        confirmedPackageIds: [linkedPackage.id],
      },
      firstAdmin,
      first.slug,
    ),
    200,
  );
  assert.equal(updatedService.id, createdService.id);
  assert.equal(updatedService.slug, createdService.slug);
  assert.equal(updatedService.name, `${sharedServiceName} renamed`);
  assert.equal(updatedService.basePriceMinor, 150000);
  assert.equal(updatedService.imageUrl, firstServicePhoto.url);
  assert.equal(updatedService.gallery[0].url, firstServicePhoto.url);
  assert.equal(
    (
      await pool.query("SELECT organizer_id FROM services WHERE id=$1", [
        createdService.id,
      ])
    ).rows[0].organizer_id,
    first.id,
  );

  const { galleryMediaIds: _gallery, ...priceOnlyEdit } = serviceBody(
    `${sharedServiceName} renamed`,
    firstServicePhoto,
  );
  const savedWithoutGallery = await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${createdService.id}`,
      "PUT",
      {
        ...priceOnlyEdit,
        basePriceMinor: 175000,
        expectedUpdatedAt: updatedService.updatedAt,
        confirmedPackageIds: [linkedPackage.id],
      },
      firstAdmin,
      first.slug,
    ),
    200,
  );
  assert.equal(savedWithoutGallery.basePriceMinor, 175000);
  assert.equal(savedWithoutGallery.gallery[0].url, firstServicePhoto.url);

  const ownCatalog = await read(
    await organizerCall(
      "/admin/organizer-catalog",
      "GET",
      undefined,
      firstAdmin,
      first.slug,
    ),
    200,
  );
  assert.deepEqual(
    new Set(ownCatalog.items.map(({ id }: { id: string }) => id)),
    new Set([created.id, linkedPackage.id, createdService.id]),
  );

  const card = (id: string) =>
    ownCatalog.items.find((item: { id: string }) => item.id === id);

  assert.equal(card(created.id).pricePesos, 3000);
  assert.equal(card(createdService.id).pricePesos, null);
  assert.equal(card(createdService.id).pricingMode, "base_excess");
  assert.equal(card(createdService.id).pricing.basePriceMinor, 175000);
  const publicDetail = await read(
    await organizerCall(
      `/organizers/${first.slug}/catalog/services/${createdService.slug}`,
      "GET",
      undefined,
    ),
    200,
  );
  assert.equal(publicDetail.serviceDetails.basePriceMinor, 175000);
  assert.deepEqual(
    publicDetail.gallery.map((image: { id: string }) => image.id),
    [firstServicePhoto.id],
  );
  assert.equal("sections" in publicDetail, false);
  const otherCatalog = await read(
    await organizerCall(
      "/admin/organizer-catalog",
      "GET",
      undefined,
      otherAdmin,
      second.slug,
    ),
    200,
  );
  assert.deepEqual(
    new Set(otherCatalog.items.map(({ id }: { id: string }) => id)),
    new Set([secondPackage.id, secondService.id]),
  );

  const publicListings = [
    {
      collection: "packages",
      own: updatedPackage,
      other: secondPackage,
    },
    {
      collection: "services",
      own: savedWithoutGallery,
      other: secondService,
    },
  ];

  for (const { collection, own, other } of publicListings) {
    assert.equal(own.slug, other.slug);

    for (const [listing, organizer] of [
      [own, first],
      [other, second],
    ] as const) {
      const scoped = await read(
        await organizerCall(
          `/organizers/${organizer.slug}/catalog/${collection}/${listing.slug}`,
          "GET",
          undefined,
        ),
        200,
      );
      assert.equal(scoped.id, listing.id);

      const byId = await read(
        await organizerCall(`/${collection}/${listing.id}`, "GET", undefined),
        200,
      );
      assert.equal(byId.id, listing.id);
      assert.equal(byId.name, listing.name);
    }
  }

  await db
    .updateTable("organizers")
    .set({ published_at: null })
    .where("id", "=", first.id)
    .executeTakeFirstOrThrow();

  const privatePackage = await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "GET",
      undefined,
      firstAdmin,
      first.slug,
    ),
    200,
  );
  assert.equal(privatePackage.publishedAt, created.publishedAt);
  assert.equal(privatePackage.imageUrl, created.imageUrl);

  const savedPrivatePackage = await read(
    await organizerCall(
      `/admin/organizer-catalog/packages/${created.id}`,
      "PUT",
      {
        ...stalePackageEdit,
        name: privatePackage.name,
        maxGuests: 90,
        expectedUpdatedAt: privatePackage.updatedAt,
      },
      firstAdmin,
      first.slug,
    ),
    200,
  );
  assert.equal(savedPrivatePackage.id, created.id);
  assert.equal(savedPrivatePackage.maxGuests, 90);
  assert.equal(savedPrivatePackage.publishedAt, created.publishedAt);

  for (const { collection, own, other } of publicListings) {
    await read(
      await organizerCall(
        `/organizers/${first.slug}/catalog/${collection}/${own.slug}`,
        "GET",
        undefined,
      ),
      404,
    );
    await read(
      await organizerCall(`/${collection}/${own.id}`, "GET", undefined),
      404,
    );
    const publicNeighbor = await read(
      await organizerCall(`/${collection}/${other.id}`, "GET", undefined),
      200,
    );
    assert.equal(publicNeighbor.id, other.id);
  }

  const owner = await organizerSession(first.id, "owner");
  const pendingOwner = await organizerSession(second.id, "owner", false);
  const venue = await insertVenueFixture(db, {
    organizer_id: first.id,
    slug: `archive-venue-${randomUUID()}`,
    name: "Archive venue",
    published_at: new Date(),
  });
  await db
    .updateTable("organizers")
    .set({ published_at: new Date() })
    .where("id", "=", first.id)
    .execute();
  const publicVenuePath = `/organizers/${first.slug}/catalog/venues/${venue.slug}`;
  await read(await organizerCall(publicVenuePath, "GET", undefined), 200);
  const booking = await db
    .insertInto("booking_requests")
    .values({ organizer_id: first.id })
    .returning("id")
    .executeTakeFirstOrThrow();
  const day = await db
    .insertInto("event_days")
    .values({
      booking_request_id: booking.id,
      event_date: new Date("2099-04-15"),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await insertDayPackageFixture(db, {
    event_day_id: day.id,
    package_id: created.id,
    added_by: "organizer",
  });
  await insertDayVenueFixture(db, {
    event_day_id: day.id,
    venue_id: venue.id,
    added_by: "organizer",
  });

  const packagePath = `/admin/organizer-catalog/packages/${created.id}`;
  const servicePath = `/admin/organizer-catalog/services/${createdService.id}`;
  const venueArchive = `/admin/venues/${venue.id}/archive`;

  for (const [path, method] of [
    [packagePath, "DELETE"],
    [servicePath, "DELETE"],
    [`${packagePath}/archive`, "POST"],
    [`${servicePath}/archive`, "POST"],
    [venueArchive, "POST"],
  ]) {
    await read(
      await organizerCall(path, method, undefined, otherAdmin, second.slug),
      404,
    );
    await read(
      await organizerCall(path, method, undefined, otherAdmin, first.slug),
      403,
    );
    await read(
      await organizerCall(path, method, undefined, customerCookie, first.slug),
      403,
    );
  }

  await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${secondService.id}/archive`,
      "POST",
      undefined,
      pendingOwner,
      second.slug,
    ),
    403,
  );
  await read(
    await organizerCall(packagePath, "DELETE", undefined, owner, first.slug),
    409,
  );
  await read(
    await organizerCall(
      servicePath,
      "DELETE",
      undefined,
      firstAdmin,
      first.slug,
    ),
    409,
  );
  await read(
    await organizerCall(
      `/admin/packages/${created.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    403,
  );

  const archivedPackage = await read(
    await organizerCall(
      `${packagePath}/archive`,
      "POST",
      undefined,
      owner,
      first.slug,
    ),
    200,
  );
  assert.ok(archivedPackage.archivedAt);
  await read(
    await organizerCall(packagePath, "DELETE", undefined, owner, first.slug),
    409,
  );
  const unusedPackage = `/admin/organizer-catalog/packages/${linkedPackage.id}`;
  await read(
    await organizerCall(
      `${unusedPackage}/archive`,
      "POST",
      undefined,
      firstAdmin,
      first.slug,
    ),
    200,
  );
  await read(
    await organizerCall(
      unusedPackage,
      "DELETE",
      undefined,
      firstAdmin,
      first.slug,
    ),
    204,
  );
  await read(
    await organizerCall(
      servicePath,
      "DELETE",
      undefined,
      firstAdmin,
      first.slug,
    ),
    409,
  );

  const unusedService = `/admin/organizer-catalog/services/${secondService.id}`;
  const archivedService = await read(
    await organizerCall(
      `${unusedService}/archive`,
      "POST",
      undefined,
      otherAdmin,
      second.slug,
    ),
    200,
  );
  assert.ok(archivedService.archivedAt);
  await read(
    await organizerCall(
      unusedService,
      "DELETE",
      undefined,
      otherAdmin,
      second.slug,
    ),
    204,
  );
  const retiredPackage = await db
    .selectFrom("packages")
    .select("deleted_at")
    .where("id", "=", linkedPackage.id)
    .executeTakeFirstOrThrow();
  const retiredService = await db
    .selectFrom("services")
    .select("deleted_at")
    .where("id", "=", secondService.id)
    .executeTakeFirstOrThrow();
  assert.ok(retiredPackage.deleted_at);
  assert.ok(retiredService.deleted_at);
  await read(
    await organizerCall(
      unusedPackage,
      "GET",
      undefined,
      firstAdmin,
      first.slug,
    ),
    404,
  );
  await read(
    await organizerCall(
      unusedService,
      "GET",
      undefined,
      otherAdmin,
      second.slug,
    ),
    404,
  );

  const { app: edge } = await import("../src/edge/server.js");
  const archivedVenue = await read(
    await edge.request(`/v1${venueArchive}`, {
      method: "POST",
      headers: { Cookie: owner, "X-Organizer-Slug": first.slug },
    }),
    200,
  );
  assert.ok(archivedVenue.archivedAt);
  await read(
    await organizerCall(
      `/admin/venues/${venue.id}`,
      "GET",
      undefined,
      firstAdmin,
      first.slug,
    ),
    404,
  );
  await read(await organizerCall(publicVenuePath, "GET", undefined), 404);
  const pin = await db
    .selectFrom("event_days_venue")
    .select("venue_version_id")
    .where("event_day_id", "=", day.id)
    .executeTakeFirstOrThrow();
  assert.equal(pin.venue_version_id, venue.version_id);
  assert.equal(spec.paths["/v1/admin/venues/{id}"].delete, undefined);
});
