import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { Client, Pool } from "pg";
import { CATALOG_COLUMNS } from "@event-management/contracts/catalog";
import { MAX_CATALOG_SEARCH_LENGTH } from "@event-management/contracts/limits/catalog";
import { hashSessionToken } from "../src/utils/session.js";
import { localR2Fetch, r2Fixture } from "./helpers/r2-fixture.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import {
  provisionTestOrganizer,
  testOrganizerId,
  testOrganizerOptions,
} from "./helpers/test-organizer.js";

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
  setTestConfig({ AI_GATEWAY_API_KEY: undefined });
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
  setTestConfig(r2Fixture);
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

  // A send covers every active event day, so each one needs a reviewed draft.
  const activeDays = (
    await pool.query(
      "select id from event_days where booking_request_id = $1 and status not in ('cancelled', 'moved') order by id",
      [bookingId],
    )
  ).rows.map((row) => row.id as string);

  for (const dayId of activeDays) {
    const preparation = await prepareDay(dayId);

    const items: any[] = preparation.items.map(
      (entry: { item: any }) => entry.item,
    );

    if (dayId === eventDayId && packageFeeMinor !== undefined) {
      const packageItem = items.find(
        (item: any) => item.type === "package",
      ) as { fixedPriceMinor: number } | undefined;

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
        includedHours: null,
        hourlyRateMinor: null,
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
          terms: preparation.draft?.terms ?? null,
          revisionReason: preparation.currentOffer
            ? "Quotation update"
            : null,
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
        terms: null,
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
  sections: [
    {
      id: randomUUID(),
      title: "The experience",
      widgets: [
        {
          id: randomUUID(),
          type: "photo",
          x: 0,
          y: 0,
          w: 6,
          h: 6,
          markdown: "",
          media: {
            kind: "image",
            source: "sample",
            url: "/images/wedding.jpg",
          },
          alt: "Table setting",
          caption: "",
        },
        {
          id: randomUUID(),
          type: "markdown",
          x: 6,
          y: 0,
          w: 6,
          h: 6,
          markdown: "## An occasion\n\nA **beautiful** celebration",
          media: null,
          alt: "",
          caption: "",
        },
      ],
    },
  ],
};

async function read(response: Response, status: number): Promise<any> {
  assert.equal(response.status, status, await response.clone().text());

  return response.status === 204 ? null : response.json();
}

async function createServiceWithPhoto(content: unknown) {
  const media = await read(
    await uploadCanvas(
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]),
      "image/png",
    ),
    201,
  );

  return read(
    await call(
      "/admin/services",
      "POST",
      {
        fixedPricePesos: null,
        includedHours: null,
        ...(content as object),
        sections: [
          {
            id: randomUUID(),
            title: "",
            widgets: [
              {
                id: randomUUID(),
                type: "photo",
                x: 0,
                y: 0,
                w: 12,
                h: 6,
                markdown: "",
                media,
                alt: "Service photo",
                caption: "",
              },
            ],
          },
        ],
      },
      adminCookie,
    ),
    201,
  );
}

test("services save directly, validate complete content, and enforce permissions", async () => {
  const content = {
    name: "Photo",
    description: "Coverage",
    hourlyRatePesos: 500,
    fixedPricePesos: null,
    includedHours: null,
  };
  await read(await call("/admin/services", "POST", content), 401);

  for (const cookie of [customerCookie, otherCustomerCookie])
    await read(await call("/admin/services", "POST", content, cookie), 403);

  // A null hourly rate is contract-valid (the field is nullable), so invalid
  // numbers and structured pricing are the rejected inputs.
  for (const invalid of [
    { hourlyRatePesos: 0 },
    { hourlyRatePesos: -1 },
    { hourlyRatePesos: 1.5 },
    { hourlyRatePesos: 2147483648 },
    { pricingMode: "rate" },
    { fixedPricePesos: 2000 },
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

  // Canvas photos are optional: cover and gallery images serve as photos.
  const withoutCanvasPhoto = await read(
    await call(
      "/admin/services",
      "POST",
      { ...content, name: "Photo without canvas" },
      adminCookie,
    ),
    201,
  );
  await read(
    await call(
      `/admin/services/${withoutCanvasPhoto.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
  const created = await createServiceWithPhoto(content);
  assert.equal(created.name, content.name);
  assert.equal(created.hourlyRatePesos, 500);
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

test("service pricing validates and switches between fixed and hourly modes", async () => {
  const hourly = {
    name: "Pricing service",
    description: "Coverage",
    hourlyRatePesos: 500,
    fixedPricePesos: null,
    includedHours: null,
  };
  const created = await createServiceWithPhoto(hourly);
  const fixedCreated = await createServiceWithPhoto({
    ...hourly,
    name: "Fixed pricing service",
    fixedPricePesos: 3000,
    includedHours: 3,
  });
  assert.deepEqual(
    [
      fixedCreated.fixedPricePesos,
      fixedCreated.includedHours,
      fixedCreated.hourlyRatePesos,
    ],
    [3000, 3, 500],
  );

  for (const pricing of [
    { fixedPricePesos: 2000, includedHours: null },
    { fixedPricePesos: null, includedHours: 2 },
    { fixedPricePesos: 0, includedHours: 2 },
    { fixedPricePesos: 2000, includedHours: 0 },
    { fixedPricePesos: 2000, includedHours: 1.5 },
    { fixedPricePesos: 2000, includedHours: 2, hourlyRatePesos: null },
  ]) {
    await read(
      await call(
        "/admin/services",
        "POST",
        {
          ...hourly,
          ...pricing,
          sections: created.sections,
        },
        adminCookie,
      ),
      400,
    );
    await read(
      await call(
        `/admin/services/${created.id}`,
        "PATCH",
        {
          ...hourly,
          ...pricing,
          expectedUpdatedAt: created.updatedAt,
        },
        adminCookie,
      ),
      400,
    );
  }

  const { fixedPricePesos: omitted, ...missingFixed } = hourly;
  await read(
    await call(
      "/admin/services",
      "POST",
      {
        ...missingFixed,
        sections: created.sections,
      },
      adminCookie,
    ),
    400,
  );
  const { includedHours: omittedHours, ...missingHours } = hourly;
  await read(
    await call(
      "/admin/services",
      "POST",
      {
        ...missingHours,
        sections: created.sections,
      },
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      {
        ...missingFixed,
        expectedUpdatedAt: created.updatedAt,
      },
      adminCookie,
    ),
    400,
  );
  const fixed = await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      {
        ...hourly,
        fixedPricePesos: 2000,
        includedHours: 2,
        expectedUpdatedAt: created.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  const publicFixed = await read(await call(`/services/${created.id}`), 200);
  assert.deepEqual(
    [
      publicFixed.fixedPricePesos,
      publicFixed.includedHours,
      publicFixed.hourlyRatePesos,
    ],
    [2000, 2, 500],
  );
  const persisted = await pool.query(
    "SELECT fixed_price_pesos, included_hours, hourly_rate_pesos FROM services WHERE id=$1",
    [created.id],
  );
  assert.deepEqual(persisted.rows[0], {
    fixed_price_pesos: 2000,
    included_hours: 2,
    hourly_rate_pesos: 500,
  });
  const backToHourly = await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      {
        ...hourly,
        expectedUpdatedAt: fixed.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(
    [
      backToHourly.fixedPricePesos,
      backToHourly.includedHours,
      backToHourly.hourlyRatePesos,
    ],
    [null, null, 500],
  );
});

test("service canvas photos replace legacy image uploads and clean up removed media", async () => {
  const content = {
    name: "Uploaded service",
    description: "Description",
    hourlyRatePesos: 300,
    fixedPricePesos: null,
    includedHours: null,
  };
  const created = await createServiceWithPhoto(content);
  const oldPhoto = created.sections[0].widgets[0].media;
  const newPhoto = await read(
    await uploadCanvas(
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]),
      "image/png",
    ),
    201,
  );
  const sections = structuredClone(created.sections);
  sections[0].widgets[0].media = newPhoto;
  const edited = await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      { ...content, sections, expectedUpdatedAt: created.updatedAt },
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
      { ...content, sections, expectedUpdatedAt: created.updatedAt },
      adminCookie,
    ),
    409,
  );
  assert.equal((await app.request(newPhoto.url)).status, 200);
  // Editing sections no longer needs a canvas photo, so an empty canvas saves.
  const emptied = await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      { ...content, sections: [], expectedUpdatedAt: edited.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(emptied.sections, []);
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

test("canvas saves publish atomically and protect concurrent edits", async () => {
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
    { services: [] },
  ])
    await read(
      await call("/admin/packages", "POST", { ...data, ...patch }, adminCookie),
      400,
    );

  const gridContent = structuredClone(data);
  Object.assign(gridContent.sections[0].widgets[0], { x: 0, y: 2, w: 4, h: 8 });
  Object.assign(gridContent.sections[0].widgets[1], {
    x: 7,
    y: 14,
    w: 5,
    h: 3,
  });
  const expectedGeometry = [
    [0, 2, 4, 8],
    [7, 14, 5, 3],
  ];

  const geometry = (item: any) =>
    item.sections[0].widgets.map(({ x, y, w, h }: any) => [x, y, w, h]);

  const created = await read(
    await call("/admin/packages", "POST", gridContent, adminCookie),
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
    "services",
  ])
    assert.equal(key in created, false);

  const detail = await read(await call(`/packages/${created.id}`), 200);
  assert.equal("services" in detail, false);
  assert.equal(detail.sections[0].widgets.length, 2);
  assert.deepEqual(geometry(detail), expectedGeometry);
  await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      { ...gridContent, services: [], expectedUpdatedAt: created.updatedAt },
      adminCookie,
    ),
    400,
  );

  const edits = await Promise.all(
    ["First edit", "Second edit"].map((name) =>
      call(
        `/admin/packages/${created.id}`,
        "PATCH",
        { ...gridContent, name, expectedUpdatedAt: created.updatedAt },
        adminCookie,
      ),
    ),
  );

  assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
  const current = await read(
    await call(`/admin/packages/${created.id}`, "GET", undefined, adminCookie),
    200,
  );
  assert.deepEqual(geometry(current), expectedGeometry);
  assert.deepEqual(
    geometry(await read(await call(`/packages/${created.id}`), 200)),
    expectedGeometry,
  );
  const [section] = gridContent.sections;
  const finerGrid = {
    ...gridContent,
    name: current.name,
    sections: [
      {
        ...section,
        columns: CATALOG_COLUMNS,
        widgets: [
          { ...section.widgets[0], x: 0, w: 8 },
          { ...section.widgets[1], x: 15, w: 9 },
        ],
      },
    ],
  };
  const savedGrid = await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      { ...finerGrid, expectedUpdatedAt: current.updatedAt },
      adminCookie,
    ),
    200,
  );
  const publicGrid = await read(await call(`/packages/${created.id}`), 200);
  assert.equal(publicGrid.sections[0].columns, CATALOG_COLUMNS);
  assert.deepEqual(geometry(publicGrid), [
    [0, 2, 8, 8],
    [15, 14, 9, 3],
  ]);
  const before = (
    await pool.query("SELECT canvas FROM packages WHERE id=$1", [created.id])
  ).rows[0].canvas;
  assert.equal(before[0].columns, CATALOG_COLUMNS);
  const bad = structuredClone(data);
  bad.sections[0].widgets[0].media = {
    kind: "image",
    source: "upload",
    id: randomUUID(),
    url: "/v1/catalog-media/missing",
  } as any;
  await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      {
        ...bad,
        name: "Must roll back",
        expectedUpdatedAt: savedGrid.updatedAt,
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
    (await pool.query("SELECT canvas FROM packages WHERE id=$1", [created.id]))
      .rows[0].canvas,
    before,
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
      await pool.query("SELECT count(*) FROM packages WHERE id=$1", [
        created.id,
      ])
    ).rows[0].count,
    "0",
  );
});

test("package descriptions are stored independently from canvas text and enforce catalog limits", async () => {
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
      await pool.query("SELECT description FROM packages WHERE id=$1", [
        created.id,
      ])
    ).rows[0].description,
    created.description,
  );
  const { description: omitted, ...legacyContent } = data;
  const changedCanvas = structuredClone(legacyContent);
  changedCanvas.sections[0].widgets[1].markdown = "## Different canvas text";
  const edited = await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      { ...changedCanvas, expectedUpdatedAt: created.updatedAt },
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
  const textOnly = await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        name: "Text-only package",
        description: "Card text without canvas widgets",
        sections: [],
      },
      adminCookie,
    ),
    201,
  );
  assert.equal(textOnly.description, "Card text without canvas widgets");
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
  await read(
    await call(
      `/admin/packages/${textOnly.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );
});

test("catalog validates widget sources, bounds, counts and paginates direct packages", async () => {
  for (const url of [
    "javascript:alert(1)",
    "http://example.test/a.mp4",
    "https://youtube.com/watch?v=bad",
    "https://example.test/page",
    "https://example.test/film.mp4",
    "https://youtu.be/aqz-KE-bpKQ",
    "https://vimeo.com/123456",
  ]) {
    const c = structuredClone(data);
    c.sections[0].widgets[0] = {
      ...c.sections[0].widgets[0],
      type: "video",
      media: { kind: "video", source: "external", url },
    };
    await read(await call("/admin/packages", "POST", c, adminCookie), 400);
  }

  const linkedPhoto = structuredClone(data);
  linkedPhoto.sections[0].widgets[0].media = {
    kind: "image",
    source: "external",
    url: "https://example.test/photo.jpg",
  };
  await read(
    await call("/admin/packages", "POST", linkedPhoto, adminCookie),
    400,
  );
  await assert.rejects(
    pool.query(
      "INSERT INTO media_assets(kind,source,url) VALUES('image','external','https://example.test/photo.jpg')",
    ),
    { code: "22P02" },
  );
  const { MAX_CATALOG_WIDGET_ROWS, MAX_CATALOG_WIDGET_Y } =
    await import("@event-management/contracts/limits/catalog");
  assert.equal(MAX_CATALOG_WIDGET_ROWS, 100);
  assert.equal(MAX_CATALOG_WIDGET_Y, 100000);
  const maxGeometry = structuredClone(data);
  maxGeometry.name = `Maximum grid ${randomUUID()}`;
  Object.assign(maxGeometry.sections[0].widgets[0], {
    y: MAX_CATALOG_WIDGET_Y,
    h: MAX_CATALOG_WIDGET_ROWS,
  });
  const maxGeometrySaved = await read(
    await call("/admin/packages", "POST", maxGeometry, adminCookie),
    201,
  );
  assert.deepEqual(
    maxGeometrySaved.sections[0].widgets.map((widget: any) => [
      widget.y,
      widget.h,
    ]),
    [
      [MAX_CATALOG_WIDGET_Y, MAX_CATALOG_WIDGET_ROWS],
      [0, 6],
    ],
  );
  await read(
    await call(
      `/admin/packages/${maxGeometrySaved.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
  );

  for (const invalidGeometry of [
    { x: 11, w: 2 },
    { h: MAX_CATALOG_WIDGET_ROWS + 1 },
    { y: MAX_CATALOG_WIDGET_Y + 1 },
    { w: 0 },
  ]) {
    const c = structuredClone(data);
    Object.assign(c.sections[0].widgets[0], invalidGeometry);
    await read(await call("/admin/packages", "POST", c, adminCookie), 400);
  }

  const c = structuredClone(data);
  c.sections[0].widgets.push({ ...c.sections[0].widgets[0] });
  await read(await call("/admin/packages", "POST", c, adminCookie), 400);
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
      await createServiceWithPhoto({
        name: `Cursor service ${i}`,
        description: "Pagination proof",
        hourlyRatePesos: 500,
      }),
    );

  for (let i = 0; i < created.length; i++)
    await pool.query(
      "UPDATE services SET created_at = $1::timestamptz, published_at = $1::timestamptz WHERE id = $2",
      [`2026-01-01T00:00:00.00000${i + 1}Z`, created[i].id],
    );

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

  const services: { id: string }[] = [];

  for (const [index, rate] of [
    [0, 765000],
    [1, 765000],
    [2, 765001],
  ]) {
    services.push(
      await createServiceWithPhoto({
        name: `Filter service ${index}`,
        description: "Filter test",
        hourlyRatePesos: rate,
      }),
    );
  }

  await pool.query(
    "UPDATE services SET hourly_rate_pesos = NULL, base_price_minor = '100' WHERE id = $1",
    [services[2].id],
  );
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
      await createServiceWithPhoto({
        name: `Filter fixed service ${index}`,
        description: "Filter test",
        fixedPricePesos: 765000,
        includedHours: 6,
        hourlyRatePesos: 12,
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
  const smallRateService = await createServiceWithPhoto({
    name: "Filter small rate service",
    description: "Filter test",
    hourlyRatePesos: 12,
  });
  const hourlyWithSmallRate = await read(
    await call(
      "/services?pricingType=base_excess&minPricePesos=12&maxPricePesos=12",
    ),
    200,
  );
  assert.ok(
    hourlyWithSmallRate.services.some(
      (s: { id: string }) => s.id === smallRateService.id,
    ),
  );
  assert.ok(
    hourlyWithSmallRate.services.every(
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
    packages: [
      "duration_minutes",
      "default_down_payment_minor",
      "venue_id",
      "venue_is_optional",
      "contents",
    ],
    services: [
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
      "maximum_pax",
      "maximum_minutes",
    ],
    venues: [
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

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const photo = await read(await uploadCanvas(png, "image/png"), 201);
  const sections = [
    {
      id: randomUUID(),
      title: "",
      widgets: [
        {
          id: randomUUID(),
          type: "photo",
          x: 0,
          y: 0,
          w: 12,
          h: 6,
          markdown: "",
          media: photo,
          alt: "Service photo",
          caption: "",
        },
      ],
    },
  ];
  const base = {
    name: `Structured ${randomUUID()}`,
    description: "Structured pricing",
    hourlyRatePesos: 500,
    fixedPricePesos: null,
    includedHours: null,
  };

  for (const override of [
    { pricingMode: "rate" },
    { category: "not-a-category" },
    { providerType: "external" },
    { availableQuantity: 2 },
    { basePriceMinor: -1 },
    { includedPax: 1.5 },
    { maximumPax: 50, includedPax: 100, extraPaxRateMinor: 100 },
    { includedPax: 100, maximumPax: null, extraPaxRateMinor: null },
    { includedMinutes: 120, maximumMinutes: 60, extraHourRateMinor: 100 },
  ])
    await read(
      await call(
        "/admin/services",
        "POST",
        {
          ...base,
          name: `${base.name}-${randomUUID()}`,
          sections,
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
        maximumPax: 200,
        maximumMinutes: 480,
        sections,
      },
      adminCookie,
    ),
    201,
  );

  assert.equal(service.pricingMode, "base_excess");
  assert.equal(service.basePriceMinor, 250000);
  assert.equal(service.includedPax, 100);
  assert.equal(service.maximumMinutes, 480);
  assert.equal(service.category, "catering");

  const serviceRow = (
    await pool.query(
      `select pricing_mode, base_price_minor, included_pax, included_minutes,
              extra_pax_rate_minor, extra_hour_rate_minor, maximum_pax,
              maximum_minutes, category, provider_type, available_quantity,
              available_unit, minimum_lead_days
       from services where id = $1`,
      [service.id],
    )
  ).rows[0];
  assert.equal(serviceRow.pricing_mode, "base_excess");
  assert.equal(Number(serviceRow.base_price_minor), 250000);
  assert.equal(Number(serviceRow.extra_pax_rate_minor), 15000);
  assert.equal(Number(serviceRow.extra_hour_rate_minor), 20000);
  assert.equal(serviceRow.included_pax, 100);
  assert.equal(serviceRow.included_minutes, 240);
  assert.equal(serviceRow.maximum_pax, 200);
  assert.equal(serviceRow.maximum_minutes, 480);
  assert.equal(serviceRow.category, "catering");
  assert.equal(serviceRow.provider_type, "supplier");
  assert.equal(serviceRow.available_quantity, 2);
  assert.equal(serviceRow.available_unit, "team");
  assert.equal(serviceRow.minimum_lead_days, 3);

  await assert.rejects(
    pool.query(
      `insert into services (name, slug, description, hourly_rate_pesos,
         pricing_mode, base_price_minor, maximum_pax, included_pax)
       values ('Check', $1, 'd', 1, 'base_excess', 100, 5, 10)`,
      [`check-${randomUUID()}`],
    ),
    /maximum_pax/,
  );

  const thumbnail = await read(await uploadCanvas(png, "image/png"), 201);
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
        sections: [],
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
    await pool.query(
      "insert into venues (organizer_id, name, slug) values ($1, 'Foreign', $2) returning id",
      [otherOrganizer, `foreign-${randomUUID()}`],
    )
  ).rows[0].id;

  const contents = {
    inclusions: [
      {
        type: "service",
        service_id: service.id,
        pax: 100,
        minutes: 240,
      },
      { type: "item", name: "Banquet chairs", quantity: 100, unit: "item" },
      { type: "note", text: "Welcome drinks on arrival" },
    ],
    exclusions: ["Fireworks", "Corkage"],
  };

  for (const override of [
    { venueId: foreignVenue },
    { venueIsOptional: true },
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

  const packageRow = (
    await pool.query(
      `select duration_minutes, default_down_payment_minor, venue_id,
              venue_is_optional, contents
       from packages where id = $1`,
      [pkg.id],
    )
  ).rows[0];
  assert.equal(packageRow.duration_minutes, 240);
  assert.equal(Number(packageRow.default_down_payment_minor), 50000);
  assert.equal(packageRow.venue_id, venue.id);
  assert.equal(packageRow.venue_is_optional, true);
  assert.equal(packageRow.contents.inclusions[0].service_id, service.id);
  assert.equal(packageRow.contents.inclusions[1].unit, "item");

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
    204,
  );

  const pricingInput = {
    basePriceMinor: 100000n,
    pax: 110,
    minutes: 300,
    includedPax: 100,
    includedMinutes: 240,
    extraPaxRateMinor: 5000n,
    extraHourRateMinor: 8000n,
    maximumPax: 200,
    maximumMinutes: 480,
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
    maximumPax: null,
    maximumMinutes: null,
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

  assert.deepEqual(
    calculateBaseExcessTotalMinor({ ...pricingInput, pax: 250 }),
    { ok: false, reason: "max_pax_exceeded" },
  );
  assert.deepEqual(
    calculateBaseExcessTotalMinor({ ...pricingInput, minutes: 600 }),
    { ok: false, reason: "max_minutes_exceeded" },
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
  await pool.query("delete from venues where id = any($1::uuid[])", [
    [venue.id, foreignVenue],
  ]);
  await pool.query("delete from organizer_memberships where organizer_id = $1", [
    otherOrganizer,
  ]);
  await pool.query("delete from organizers where id = $1", [otherOrganizer]);
  await pool.query("delete from users where id = $1", [otherUser]);
});
test("gallery, add-ons, minimum pax and rate pricing round-trip", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);

  const upload = async () =>
    read(await uploadCanvas(png, "image/png"), 201);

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
  const sections = [
    {
      id: randomUUID(),
      title: "",
      widgets: [
        {
          id: randomUUID(),
          type: "photo",
          x: 0,
          y: 0,
          w: 12,
          h: 6,
          markdown: "",
          media: servicePhoto,
          alt: "Service photo",
          caption: "",
        },
      ],
    },
  ];
  const serviceInput = {
    name: `Rate service ${randomUUID()}`,
    description: "Priced per guest",
    fixedPricePesos: null,
    includedHours: null,
    sections,
    eventType: "Christening",
    pricingMode: "rate",
    rateUnit: "pax",
    basePriceMinor: 25000,
    minimumPax: 20,
    maximumPax: 100,
    galleryMediaIds: [first.id, servicePhoto.id, first.id],
  };

  for (const invalid of [
    { rateUnit: null },
    { rateUnit: "day" },
    { minimumPax: 0 },
    { maximumPax: 10 },
  ])
    await post("/admin/services", { ...serviceInput, ...invalid }, 400);

  const service = await post("/admin/services", serviceInput);
  assert.equal(service.pricingMode, "rate");
  assert.equal(service.rateUnit, "pax");
  assert.equal(service.minimumPax, 20);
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
  const { minimumPax, rateUnit, galleryMediaIds, ...olderClient } =
    serviceInput;
  const kept = await update(`/admin/services/${service.id}`, {
    ...olderClient,
    expectedUpdatedAt: service.updatedAt,
  });
  assert.equal(kept.rateUnit, rateUnit);
  assert.equal(kept.minimumPax, minimumPax);
  assert.equal(kept.gallery.length, new Set(galleryMediaIds).size);

  // Fixed pricing ignores hidden included amounts above the maximums.
  const fixed = await update(`/admin/services/${service.id}`, {
    ...olderClient,
    pricingMode: "fixed",
    basePriceMinor: 500000,
    includedPax: 500,
    includedMinutes: 600,
    maximumMinutes: 60,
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
    sections: [],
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

test("service totals cover rate units, rounding and hard caps", async () => {
  const { calculateServiceTotalMinor } = await import(
    "@event-management/contracts/catalog-service-terms"
  );
  const base = {
    pricingMode: "rate" as const,
    basePriceMinor: 101n,
    pax: 5,
    minutes: 30,
    includedPax: null,
    includedMinutes: null,
    extraPaxRateMinor: null,
    extraHourRateMinor: null,
    maximumPax: 10,
    maximumMinutes: 120,
  };

  const total = (override: object) => {
    const result = calculateServiceTotalMinor({ ...base, ...override });

    return result.ok ? result.totalMinor : result.reason;
  };

  assert.equal(total({ rateUnit: "pax" }), 505n);
  assert.equal(total({ rateUnit: "pax", minimumPax: 8 }), 808n);
  assert.equal(total({ rateUnit: "pax", pax: 11 }), "max_pax_exceeded");
  assert.equal(total({ rateUnit: "pax", pax: null }), "missing_pax");
  assert.equal(total({ rateUnit: "hour" }), 51n);
  assert.equal(total({ rateUnit: "hour", minutes: 121 }), "max_minutes_exceeded");
  assert.equal(total({ rateUnit: "hour", minutes: null }), "missing_minutes");
  assert.equal(total({ rateUnit: null }), "missing_rate_unit");
});

test("public catalog pages batch repeated canvas references and preserve detail output", async (t) => {
  const otherOrganizerId = randomUUID();
  const linkedPackageId = randomUUID();
  const linkedServiceId = randomUUID();
  const mediaId = randomUUID();
  const price = 917314;
  const organizerIds = [
    testOrganizerId,
    testOrganizerId,
    testOrganizerId,
    otherOrganizerId,
  ];

  const packageIds: string[] = [];
  const serviceIds: string[] = [];

  t.after(async () => {
    await pool.query("DELETE FROM packages WHERE id = ANY($1)", [
      [...packageIds, linkedPackageId],
    ]);
    await pool.query("DELETE FROM services WHERE id = ANY($1)", [
      [...serviceIds, linkedServiceId],
    ]);
    await pool.query("DELETE FROM media_assets WHERE id = $1", [mediaId]);
    await pool.query("DELETE FROM organizers WHERE id = $1", [
      otherOrganizerId,
    ]);
  });

  await pool.query(
    "INSERT INTO organizers (id, slug, name, published_at) VALUES ($1, $2, $3, now())",
    [otherOrganizerId, "catalog-batch-test", "Catalog batch test"],
  );
  await pool.query(
    "INSERT INTO packages (id, name, slug, price, max_guests) VALUES ($1, 'Batch reference', 'batch-reference', 500, 100)",
    [linkedPackageId],
  );
  await pool.query(
    "INSERT INTO services (id, name, slug, description, hourly_rate_pesos) VALUES ($1, 'Batch reference', 'batch-reference', '', 500)",
    [linkedServiceId],
  );
  await pool.query(
    "INSERT INTO media_assets (id, kind, source, url) VALUES ($1, 'image', 'sample', '/images/wedding.jpg')",
    [mediaId],
  );

  const widget = (type: "photo" | "package" | "service", y: number) => ({
    id: randomUUID(),
    type,
    x: 0,
    y,
    w: 6,
    h: 4,
    markdown: "",
    alt: "",
    caption: "",
    mediaId: type === "photo" ? mediaId : null,
    autoplay: false,
    ...(type === "package" ? { packageId: linkedPackageId } : {}),
    ...(type === "service" ? { serviceId: linkedServiceId } : {}),
  });

  const canvas = JSON.stringify([
    {
      id: randomUUID(),
      title: "Repeated links",
      columns: CATALOG_COLUMNS,
      widgets: [widget("photo", 0), widget("package", 4), widget("service", 8)],
    },
  ]);

  for (const [index, organizerId] of organizerIds.entries()) {
    const slug = "batch-list-" + index;
    const values = [organizerId, "Batch listing " + index, slug, canvas, price];
    packageIds.push(
      (
        await pool.query<{ id: string }>(
          "INSERT INTO packages (organizer_id, name, slug, canvas, price, max_guests) VALUES ($1, $2, $3, $4, $5, 100) RETURNING id",
          values,
        )
      ).rows[0]!.id,
    );
    serviceIds.push(
      (
        await pool.query<{ id: string }>(
          "INSERT INTO services (organizer_id, name, slug, canvas, hourly_rate_pesos, description, pricing_mode, base_price_minor) VALUES ($1, $2, $3, $4, $5::integer, '', 'base_excess', $5::bigint * 100) RETURNING id",
          values,
        )
      ).rows[0]!.id,
    );
  }

  const selectQueries: string[] = [];
  const query = Client.prototype.query;

  const mock = t.mock.method(
    Client.prototype,
    "query",
    function (this: Client, ...args: unknown[]) {
      const statement = args[0];
      const sql =
        typeof statement === "string"
          ? statement
          : (statement as { text?: string } | undefined)?.text;

      if (sql?.startsWith("select ")) selectQueries.push(sql);

      return Reflect.apply(query, this, args);
    },
  );

  for (const [kind, ids] of [
    ["packages", packageIds],
    ["services", serviceIds],
  ] as const) {
    selectQueries.length = 0;
    const pricing = kind === "services" ? "&pricingType=base_excess" : "";
    const page = await read(
      await call(
        "/" +
          kind +
          "?limit=4&minPricePesos=" +
          price +
          "&maxPricePesos=" +
          price +
          pricing,
      ),
      200,
    );

    // One list query plus three deduplicated lookups for each of two organizers.
    assert.equal(selectQueries.length, 7);
    assert.ok(selectQueries.every((sql) => !sql.startsWith('select "canvas"')));
    assert.deepEqual(
      new Set(page[kind].map(({ id }: { id: string }) => id)),
      new Set(ids),
    );

    for (const item of page[kind] as any[]) {
      const detail = await read(await call("/" + kind + "/" + item.id), 200);
      // Detail responses additionally resolve structured references.
      const { details: _details, ...detailRest } = detail as Record<
        string,
        unknown
      >;
      assert.deepEqual(item, detailRest);
      const widgets = (item as any).sections[0].widgets;

      if (item.id === ids.at(-1)) {
        assert.deepEqual(
          widgets.map(({ type }: { type: string }) => type),
          ["package", "service"],
        );
        assert.equal(widgets[0].package, null);
        assert.equal(widgets[1].service, null);
      } else {
        assert.equal(widgets[0].media.url, "/images/wedding.jpg");
        assert.equal(widgets[1].package.id, linkedPackageId);
        assert.equal(widgets[2].service.id, linkedServiceId);
      }
    }
  }

  mock.mock.restore();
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

async function uploadCanvas(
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

  const bytes = new Uint8Array([
    0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115,
    111, 109,
  ]);
  const media = await read(await uploadCanvas(bytes, "video/mp4"), 201);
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
        sections: [
          {
            id: randomUUID(),
            title: "Film",
            widgets: [
              {
                id: randomUUID(),
                type: "video",
                x: 0,
                y: 0,
                w: 12,
                h: 6,
                markdown: "",
                media,
                alt: "",
                caption: "",
              },
            ],
          },
        ],
      },
      adminCookie,
    ),
    201,
  );
  const stream = await app.request(media.url);
  assert.equal(stream.status, 200);
  assert.equal(stream.headers.get("cache-control"), "no-cache");
  assert.equal(stream.headers.get("content-type"), "video/mp4");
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
  assert.equal(await partial.text(), "ftyp");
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
  const pending = await read(await uploadCanvas(bytes, "video/mp4"), 201);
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
test("video autoplay is opt-in, persists on public reads, and cannot be enabled for other widgets", async () => {
  const ordinary = await read(
    await call("/admin/packages", "POST", data, adminCookie),
    201,
  );
  assert.ok(
    ordinary.sections[0].widgets.every(
      (widget: { autoplay: boolean }) => widget.autoplay === false,
    ),
  );

  for (const index of [0, 1]) {
    const invalid = structuredClone(data);
    Object.assign(invalid.sections[0].widgets[index], { autoplay: true });
    await read(
      await call("/admin/packages", "POST", invalid, adminCookie),
      400,
    );
  }

  const invalidEdit = structuredClone(data);
  Object.assign(invalidEdit.sections[0].widgets[0], { autoplay: true });
  await read(
    await call(
      `/admin/packages/${ordinary.id}`,
      "PATCH",
      { ...invalidEdit, expectedUpdatedAt: ordinary.updatedAt },
      adminCookie,
    ),
    400,
  );
  assert.equal(
    (await read(await call(`/packages/${ordinary.id}`), 200)).sections[0]
      .widgets[0].autoplay,
    false,
  );
  const mp4 = new Uint8Array([
    0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115,
    111, 109,
  ]);
  const media = await read(await uploadCanvas(mp4, "video/mp4"), 201);
  const video = {
    id: randomUUID(),
    type: "video",
    x: 0,
    y: 0,
    w: 12,
    h: 6,
    markdown: "",
    media,
    alt: "",
    caption: "Event film",
    autoplay: true,
  };
  const content = {
    ...data,
    name: "Autoplay film",
    sections: [{ id: randomUUID(), title: "Film", widgets: [video] }],
  };
  const created = await read(
    await call("/admin/packages", "POST", content, adminCookie),
    201,
  );
  const published = await read(await call(`/packages/${created.id}`), 200);
  assert.equal(published.sections[0].widgets[0].autoplay, true);
  assert.equal(published.sections[0].widgets[0].caption, "Event film");
  assert.equal(
    (
      await pool.query(
        "SELECT canvas->0->'widgets'->0->>'autoplay' AS autoplay FROM packages WHERE id=$1",
        [created.id],
      )
    ).rows[0].autoplay,
    "true",
  );
  const invalid = {
    ...content,
    sections: [
      { ...content.sections[0], widgets: [{ ...video, autoplay: "true" }] },
    ],
  };
  await read(await call("/admin/packages", "POST", invalid, adminCookie), 400);
  const edited = await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      {
        ...content,
        sections: [
          { ...content.sections[0], widgets: [{ ...video, autoplay: false }] },
        ],
        expectedUpdatedAt: created.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  assert.equal(edited.sections[0].widgets[0].autoplay, false);
  assert.equal(
    (await read(await call(`/packages/${created.id}`), 200)).sections[0]
      .widgets[0].autoplay,
    false,
  );
  await read(
    await call(
      `/admin/packages/${ordinary.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    204,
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
test("pending media stays private, published video streams ranges, and cleanup preserves saved assets", async () => {
  const mp4 = new Uint8Array([
    0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115,
    111, 109,
  ]);
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  await read(await uploadCanvas(mp4, "video/mp4", customerCookie), 403);
  await read(await uploadCanvas(mp4, "image/png"), 400);
  const media = await read(await uploadCanvas(mp4, "video/mp4"), 201);
  const thumbnail = await read(await uploadCanvas(png, "image/png"), 201);
  const adminId = await actorIdForCookie(adminCookie);
  const pendingVideoKey = `pending/${adminId}/${media.id}.mp4`;
  const pendingThumbnailKey = `pending/${adminId}/${thumbnail.id}.png`;
  assert.equal(
    (await mediaStorageRecord(media.id)).storage_key,
    pendingVideoKey,
  );
  assert.equal((await mediaStorageRecord(media.id)).created_by, adminId);
  assert.equal(
    (await mediaStorageRecord(thumbnail.id)).storage_key,
    pendingThumbnailKey,
  );
  assertStoredMedia(pendingVideoKey, mp4, "video/mp4");
  assertStoredMedia(pendingThumbnailKey, png, "image/png");
  await read(await app.request(media.url), 404);
  const c = {
    ...data,
    thumbnailMediaId: thumbnail.id,
    sections: [
      {
        id: randomUUID(),
        title: "Film",
        widgets: [
          {
            id: randomUUID(),
            type: "video",
            x: 0,
            y: 0,
            w: 12,
            h: 6,
            markdown: "",
            media,
            alt: "",
            caption: "Event film",
          },
        ],
      },
    ],
  };
  const saved = await read(
    await call("/admin/packages", "POST", c, adminCookie),
    201,
  );
  const packageVideoKey = `packages/${saved.id}/videos/${media.id}.mp4`;
  const packageThumbnailKey = `packages/${saved.id}/images/${thumbnail.id}.png`;
  assert.equal(
    (await mediaStorageRecord(media.id)).storage_key,
    packageVideoKey,
  );
  assert.equal(
    (await mediaStorageRecord(thumbnail.id)).storage_key,
    packageThumbnailKey,
  );
  assertStoredMedia(packageVideoKey, mp4, "video/mp4");
  assertStoredMedia(packageThumbnailKey, png, "image/png");
  assert.equal(storedImages.has(storageObjectPath(pendingVideoKey)), false);
  assert.equal(storedImages.has(storageObjectPath(pendingThumbnailKey)), false);
  const stream = await app.request(media.url);
  assert.equal(stream.status, 200);
  assert.equal(stream.headers.get("accept-ranges"), "bytes");
  assert.deepEqual(new Uint8Array(await stream.arrayBuffer()), mp4);
  const part = await app.request(media.url, {
    headers: { Range: "bytes=4-7" },
  });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), `bytes 4-7/${mp4.length}`);
  assert.equal(Buffer.from(await part.arrayBuffer()).toString(), "ftyp");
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
      `/admin/packages/${saved.id}`,
      "PATCH",
      { ...data, expectedUpdatedAt: saved.updatedAt },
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
  const pending = await read(await uploadCanvas(mp4, "video/mp4"), 201);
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
  const old = await read(await uploadCanvas(png, "image/png"), 201);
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
  const media = await read(await uploadCanvas(png, "image/png"), 201);
  const c = structuredClone(data);
  c.sections[0].widgets[0].media = media;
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
  const media = await read(await uploadCanvas(png, "image/png"), 201);
  const pendingKey = `pending/${await actorIdForCookie(adminCookie)}/${media.id}.png`;
  const sections = structuredClone(data.sections);
  sections[0].widgets[0] = { ...sections[0].widgets[0], media };
  sections[0].widgets[1] = { ...sections[0].widgets[1] };
  const content = {
    ...data,
    name: `Promotion retry ${randomUUID()}`,
    sections,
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

  const noSuchKeyMedia = await read(await uploadCanvas(png, "image/png"), 201);
  const noSuchKeyPendingKey = `pending/${await actorIdForCookie(adminCookie)}/${noSuchKeyMedia.id}.png`;
  const noSuchKeySections = structuredClone(data.sections);
  noSuchKeySections[0].widgets[0] = {
    ...noSuchKeySections[0].widgets[0],
    media: noSuchKeyMedia,
  };
  const noSuchKeyContent = {
    ...data,
    name: `NoSuchKey promotion retry ${randomUUID()}`,
    sections: noSuchKeySections,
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

  const retainedMedia = await read(await uploadCanvas(png, "image/png"), 201);
  const retainedPendingKey = `pending/${await actorIdForCookie(adminCookie)}/${retainedMedia.id}.png`;
  const retainedSections = structuredClone(data.sections);
  retainedSections[0].widgets[0] = {
    ...retainedSections[0].widgets[0],
    media: retainedMedia,
  };
  const retainedContent = {
    ...data,
    name: `Promotion delete retry ${randomUUID()}`,
    sections: retainedSections,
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
  const media = await read(await uploadCanvas(png, "image/png"), 201);
  const pendingKey = `pending/${await actorIdForCookie(adminCookie)}/${media.id}.png`;
  const sections = structuredClone(data.sections);
  sections[0].widgets[0].media = media;
  await read(
    await call(
      `/admin/packages/${created.id}`,
      "PATCH",
      {
        ...packageContent,
        sections,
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

test("concurrent listings cannot claim the same uploads in opposite thumbnail and canvas roles", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const first = await read(await uploadCanvas(png, "image/png"), 201);
  const second = await read(await uploadCanvas(png, "image/png"), 201);

  const results = await Promise.all(
    [first, second].map((thumbnail, index) => {
      const sections = structuredClone(data.sections);
      sections[0].widgets[0].media = index === 0 ? second : first;

      return call(
        "/admin/packages",
        "POST",
        {
          ...data,
          name: "Concurrent listing " + index,
          thumbnailMediaId: thumbnail.id,
          sections,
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
    const thumbnail = await read(await uploadCanvas(png, "image/png"), 201);
    const base =
      kind === "packages"
        ? data
        : {
            description: "Gallery",
            hourlyRatePesos: 200,
            fixedPricePesos: null,
            includedHours: null,
            sections: data.sections,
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
    const sections = structuredClone(data.sections);
    sections[0].widgets[0].media = thumbnail;
    const updated = await read(
      await call(
        "/admin/" + kind + "/" + saved.id,
        "PATCH",
        {
          ...listing,
          sections,
          expectedUpdatedAt: saved.updatedAt,
        },
        other,
      ),
      200,
    );
    assert.equal(updated.sections[0].widgets[0].media.id, thumbnail.id);
    assert.equal(updated.imageUrl, thumbnail.url);
  }

  const media = await read(await uploadCanvas(png, "image/png"), 201);
  assert.equal((await app.request(media.url)).status, 404);
  assert.equal(
    (await app.request(media.url, { headers: { Cookie: adminCookie } })).status,
    200,
  );
  const c = structuredClone(data);
  c.sections[0].widgets[0].media = media;
  await read(await call("/admin/packages", "POST", c, other), 400);
  const uppercase = structuredClone(c);
  assert.ok(uppercase.sections[0].widgets[0].media);
  Object.assign(uppercase.sections[0].widgets[0].media, {
    id: media.id.toUpperCase(),
  });
  await read(await call("/admin/packages", "POST", uppercase, other), 400);
  const pkg = await read(
    await call("/admin/packages", "POST", uppercase, adminCookie),
    201,
  );
  assert.equal(pkg.sections[0].widgets[0].media.id, media.id);
  assert.equal(
    (
      await pool.query(
        "SELECT canvas->0->'widgets'->0->>'mediaId' AS id FROM packages WHERE id=$1",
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

test("canvas collection, Markdown and transport boundaries are enforced", async () => {
  const {
    MAX_CATALOG_WIDGETS,
    MAX_CATALOG_SECTIONS,
    MAX_WIDGET_MARKDOWN_LENGTH,
  } = await import("@event-management/contracts/catalog");
  const { CATALOG_JSON_BODY_LIMIT_BYTES } =
    await import("../src/constants/http.js");
  const { MAX_VIDEO_SIZE_BYTES } =
    await import("@event-management/contracts/limits/videos");

  const makeWidget = (i: number, length = 1) => ({
    id: randomUUID(),
    type: "markdown",
    x: 0,
    y: i,
    w: 12,
    h: 1,
    markdown: "a".repeat(length),
    media: null,
    alt: "",
    caption: "",
  });

  const maximum = {
    ...data,
    sections: [
      {
        id: randomUUID(),
        title: "",
        widgets: Array.from({ length: MAX_CATALOG_WIDGETS }, (_, i) =>
          makeWidget(i, MAX_WIDGET_MARKDOWN_LENGTH),
        ),
      },
    ],
  };

  const saved = await read(
    await call("/admin/packages", "POST", maximum, adminCookie),
    201,
  );
  assert.equal(saved.sections[0].widgets.length, MAX_CATALOG_WIDGETS);
  await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...maximum,
        sections: [
          {
            ...maximum.sections[0],
            widgets: [...maximum.sections[0].widgets, makeWidget(101)],
          },
        ],
      },
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        sections: Array.from({ length: MAX_CATALOG_SECTIONS + 1 }, () => ({
          id: randomUUID(),
          title: "",
          widgets: [],
        })),
      },
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        sections: [
          {
            id: randomUUID(),
            title: "",
            widgets: [makeWidget(0, MAX_WIDGET_MARKDOWN_LENGTH + 1)],
          },
        ],
      },
      adminCookie,
    ),
    400,
  );
  const oversized = await app.request("/v1/admin/packages", {
    method: "POST",
    headers: { Cookie: adminCookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      padding: "a".repeat(CATALOG_JSON_BODY_LIMIT_BYTES),
    }),
  });
  assert.equal(oversized.status, 413);
  await read(
    await uploadCanvas(new Uint8Array(MAX_VIDEO_SIZE_BYTES + 1), "video/mp4"),
    413,
  );
});

test("service canvases save rich content directly and enforce media ownership", async () => {
  const image = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const mp4 = new Uint8Array([
    0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115,
    111, 109,
  ]);
  const photo = await read(await uploadCanvas(image, "image/png"), 201);
  const video = await read(await uploadCanvas(mp4, "video/mp4"), 201);
  const sections = [
    {
      id: randomUUID(),
      title: "Gallery",
      widgets: [
        {
          id: randomUUID(),
          type: "photo",
          x: 0,
          y: 0,
          w: 6,
          h: 6,
          markdown: "",
          media: photo,
          alt: "Photo",
          caption: "",
          autoplay: false,
        },
        {
          id: randomUUID(),
          type: "video",
          x: 6,
          y: 3,
          w: 5,
          h: 8,
          markdown: "",
          media: video,
          alt: "Film",
          caption: "Film caption",
          autoplay: true,
        },
        {
          id: randomUUID(),
          type: "markdown",
          x: 2,
          y: 12,
          w: 8,
          h: 4,
          markdown: "## Details\n\n**Custom content**",
          media: null,
          alt: "",
          caption: "",
          autoplay: false,
        },
      ],
    },
    {
      id: randomUUID(),
      title: "More details",
      widgets: [
        {
          id: randomUUID(),
          type: "markdown",
          x: 1,
          y: 2,
          w: 5,
          h: 3,
          markdown: "Additional details",
          media: null,
          alt: "",
          caption: "",
          autoplay: false,
        },
      ],
    },
  ];
  const service = {
    name: "Canvas service",
    description: "Summary",
    hourlyRatePesos: 100,
    fixedPricePesos: null,
    includedHours: null,
    sections,
  };
  const created = await read(
    await call("/admin/services", "POST", service, adminCookie),
    201,
  );
  const adminId = await actorIdForCookie(adminCookie);
  const servicePhotoKey = `services/${created.id}/images/${photo.id}.png`;
  const serviceVideoKey = `services/${created.id}/videos/${video.id}.mp4`;
  assert.equal(
    (await mediaStorageRecord(photo.id)).storage_key,
    servicePhotoKey,
  );
  assert.equal(
    (await mediaStorageRecord(video.id)).storage_key,
    serviceVideoKey,
  );
  assertStoredMedia(servicePhotoKey, image, "image/png");
  assertStoredMedia(serviceVideoKey, mp4, "video/mp4");
  assert.equal(
    storedImages.has(storageObjectPath(`pending/${adminId}/${photo.id}.png`)),
    false,
  );
  assert.equal(
    storedImages.has(storageObjectPath(`pending/${adminId}/${video.id}.mp4`)),
    false,
  );
  const savedCanvas = (
    await pool.query("SELECT canvas FROM services WHERE id=$1", [created.id])
  ).rows[0].canvas;
  assert.deepEqual(
    savedCanvas,
    sections.map((section) => ({
      id: section.id,
      title: section.title,
      widgets: section.widgets.map(({ media, ...widget }) => ({
        ...widget,
        mediaId: media?.id ?? null,
      })),
    })),
  );
  const visible = await read(await call(`/services/${created.id}`), 200);
  assert.equal(visible.imageUrl, null);
  assert.deepEqual(
    visible.sections[0].widgets.map((w: any) => [w.type, w.x, w.y, w.w, w.h]),
    [
      ["photo", 0, 0, 6, 6],
      ["video", 6, 3, 5, 8],
      ["markdown", 2, 12, 8, 4],
    ],
  );
  assert.equal(visible.sections[0].widgets[1].autoplay, true);
  assert.equal(
    visible.sections[0].widgets[2].markdown,
    "## Details\n\n**Custom content**",
  );
  assert.equal((await call(`/catalog-media/${photo.id}`)).status, 200);
  const { sections: ignored, ...legacy } = service;
  const edited = await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      { ...legacy, name: "Changed", expectedUpdatedAt: created.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(
    (await pool.query("SELECT canvas FROM services WHERE id=$1", [created.id]))
      .rows[0].canvas,
    savedCanvas,
  );
  await read(
    await call(
      `/admin/services/${created.id}`,
      "PATCH",
      {
        ...legacy,
        name: "Stale edit",
        expectedUpdatedAt: created.updatedAt,
      },
      adminCookie,
    ),
    409,
  );
  assert.deepEqual(
    (await pool.query("SELECT canvas FROM services WHERE id=$1", [created.id]))
      .rows[0].canvas,
    savedCanvas,
  );
  assert.equal(edited.sections[0].widgets[0].media.id, photo.id);
  assert.deepEqual(
    edited.sections[0].widgets.map((w: any) => [w.x, w.y, w.w, w.h]),
    [
      [0, 0, 6, 6],
      [6, 3, 5, 8],
      [2, 12, 8, 4],
    ],
  );
  assert.equal(
    (await read(await call(`/services/${created.id}`), 200)).name,
    "Changed",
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
  assert.equal(
    (await pool.query("SELECT id FROM media_assets WHERE id=$1", [video.id]))
      .rowCount,
    0,
  );
});

test("booking-owned packages retain the inquiry and isolate copied media", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const media = await read(await uploadCanvas(png, "image/png"), 201);
  const thumbnail = await read(await uploadCanvas(png, "image/png"), 201);
  const includedService = await createServiceWithPhoto({
    name: `Included ${randomUUID()}`,
    description: "Coverage",
    hourlyRatePesos: 500,
  });
  const content = {
    ...data,
    name: `Original ${randomUUID()}`,
    thumbnailMediaId: thumbnail.id,
    sections: [
      {
        id: randomUUID(),
        title: "",
        widgets: [
          {
            id: randomUUID(),
            type: "photo",
            x: 0,
            y: 0,
            w: 12,
            h: 6,
            markdown: "",
            media,
            alt: "",
            caption: "",
          },
          {
            id: randomUUID(),
            type: "service",
            x: 0,
            y: 6,
            w: 6,
            h: 3,
            markdown: "",
            media: null,
            alt: "",
            caption: "Included service",
            autoplay: false,
            serviceId: includedService.id,
          },
        ],
      },
    ],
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
      { date: "2099-01-02", guestCount: 50, packageId: original.id },
      {
        date: "2099-01-03",
        guestCount: 60,
        services: [{ serviceId: includedService.id }],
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
  };
  await read(
    await call(
      `/admin/booking-requests/${booking.id}/custom-package`,
      "POST",
      { ...save, services: [] },
      adminCookie,
    ),
    400,
  );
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
  const copiedMediaId = custom.sections[0].widgets[0].media.id;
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
  const privateWidget = {
    id: randomUUID(),
    type: "package",
    x: 0,
    y: 0,
    w: 6,
    h: 4,
    markdown: "",
    media: null,
    alt: "",
    caption: "",
    autoplay: false,
    packageId: custom.id,
  };
  await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...data,
        name: `Private link ${randomUUID()}`,
        sections: [{ id: randomUUID(), title: "", widgets: [privateWidget] }],
      },
      adminCookie,
    ),
    400,
  );

  assert.equal("services" in custom, false);
  assert.equal("services" in original, false);
  assert.equal(custom.sections[0].widgets[1].service.id, includedService.id);
  assert.equal(custom.sections[0].widgets[1].caption, "Included service");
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
  await saveDaySelections(booking, siblingId, { packageId: custom.id });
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
        requestedDays: [{ date: "2099-01-02", packageId: custom.id }],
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
        sections: custom.sections,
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
        sections: custom.sections,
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
  // The sibling day still selects the canvas service, which is not a contents
  // inclusion, so its PHP 500 base price is charged as its own line.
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
        sections: [],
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
  await read(
    await call(
      `/admin/services/${includedService.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    200,
  );
  const privatePackage = await read(
    await call(
      `/booking-requests/${booking.id}/package?eventDayId=${dayId}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(privatePackage.package.sections[0].widgets[1].service, null);
  assert.equal(
    privatePackage.package.sections[0].widgets[1].caption,
    "Included service",
  );
});

test("quotations do not retain removed package media or grant historical media access", async () => {
  const { cleanupStaleCatalogMediaService } =
    await import("../src/services/catalog-media/cleanup-stale-catalog-media.js");
  const media = await read(
    await uploadCanvas(
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]),
      "image/png",
    ),
    201,
  );
  const content = {
    ...data,
    name: `Quotation media ${randomUUID()}`,
    sections: [
      {
        id: randomUUID(),
        title: "Current image",
        widgets: [
          {
            id: randomUUID(),
            type: "photo",
            x: 0,
            y: 0,
            w: 12,
            h: 6,
            markdown: "",
            media,
            alt: "Current photo",
            caption: "",
          },
        ],
      },
    ],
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
          requestedDays: [{ date: "2099-01-02", packageId: pkg.id }],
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
        sections: [],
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
  assert.equal(
    sentDay.items[0].fixedPriceMinor,
    sent.items[0].fixedPriceMinor,
  );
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

test("linked service widgets are validated, hydrated, and protect references", async () => {
  const serviceInput = {
    name: "Linked service",
    description: "Actual description",
    hourlyRatePesos: 500,
    fixedPricePesos: null,
    includedHours: null,
    sections: [data.sections[0]],
  };
  const service = await read(
    await call("/admin/services", "POST", serviceInput, adminCookie),
    201,
  );
  const widget = {
    id: randomUUID(),
    type: "service",
    x: 0,
    y: 0,
    w: 6,
    h: 4,
    markdown: "",
    media: null,
    alt: "",
    caption: "Our recommendation",
    autoplay: false,
    serviceId: service.id,
    service: {
      id: service.id,
      slug: "forged",
      name: "Forged",
      description: "Forged",
      imageUrl: null,
    },
  };
  const sections = [{ id: randomUUID(), title: "Services", widgets: [widget] }];
  const content = { ...data, name: "Linked package", sections };
  await read(
    await call("/admin/packages", "POST", content, customerCookie),
    403,
  );

  for (const bad of [
    { ...widget, serviceId: null },
    { ...widget, markdown: "bad" },
    { ...widget, autoplay: true },
    { ...widget, type: "markdown", markdown: "bad" },
    { ...widget, serviceId: randomUUID() },
  ]) {
    await read(
      await call(
        "/admin/packages",
        "POST",
        { ...content, sections: [{ ...sections[0], widgets: [bad] }] },
        adminCookie,
      ),
      400,
    );
  }

  const pkg = await read(
    await call("/admin/packages", "POST", content, adminCookie),
    201,
  );
  await read(
    await call(
      `/admin/services/${service.id.toUpperCase()}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    409,
  );
  const stored = await pool.query("select canvas from packages where id = $1", [
    pkg.id,
  ]);
  assert.equal(stored.rows[0].canvas[0].widgets[0].serviceId, service.id);
  assert.equal("service" in stored.rows[0].canvas[0].widgets[0], false);
  const chunks = await pool.query(
    "select chunk_key, content_markdown, media_id from catalog_knowledge where package_id = $1",
    [pkg.id],
  );

  const serviceChunk = chunks.rows.find((row) => row.chunk_key === "text");

  // Knowledge indexes structured fields only; legacy canvas captions are not embedded.
  assert.match(serviceChunk.content_markdown, /Catalog package/);
  assert.match(serviceChunk.content_markdown, /Linked package/);
  assert.doesNotMatch(
    serviceChunk.content_markdown,
    /Our recommendation|Forged|Linked service/,
  );
  assert.equal(serviceChunk.media_id, null);
  const publicPackage = await read(await call(`/packages/${pkg.id}`), 200);
  assert.equal(
    publicPackage.sections[0].widgets[0].service.name,
    "Linked service",
  );
  assert.equal(publicPackage.sections[0].widgets[0].service.imageUrl, null);
  await read(
    await call(
      `/admin/services/${service.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    409,
  );
  const other = await read(
    await call(
      "/admin/services",
      "POST",
      {
        ...serviceInput,
        name: "Service owner",
        sections: [data.sections[0], sections[0]],
      },
      adminCookie,
    ),
    201,
  );
  await read(
    await call(`/admin/packages/${pkg.id}`, "DELETE", undefined, adminCookie),
    204,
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
  await read(
    await call(`/admin/services/${other.id}`, "DELETE", undefined, adminCookie),
    204,
  );
  const replacement = await read(
    await call("/admin/packages", "POST", content, adminCookie),
    201,
  );
  const renamed = await read(
    await call(
      `/admin/services/${service.id}`,
      "PATCH",
      {
        ...serviceInput,
        name: "Renamed service",
        expectedUpdatedAt: service.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  assert.equal(
    (await read(await call(`/packages/${replacement.id}`), 200)).sections[0]
      .widgets[0].service.name,
    "Renamed service",
  );
  await read(
    await call(
      `/admin/services/${service.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    200,
  );
  const unavailable = await read(
    await call(`/packages/${replacement.id}`),
    200,
  );
  assert.equal(unavailable.sections[0].widgets[0].service, null);
  const retained = await read(
    await call(
      `/admin/packages/${replacement.id}`,
      "PATCH",
      { ...content, expectedUpdatedAt: replacement.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.equal(retained.sections[0].widgets[0].serviceId, service.id);
  assert.equal(retained.sections[0].widgets[0].service, null);
  await read(
    await call(
      "/admin/packages",
      "POST",
      { ...content, name: "New link" },
      adminCookie,
    ),
    400,
  );
  assert.ok(renamed.id);
});

test("linked package widgets hydrate public records and protect both owner types", async () => {
  const target = await read(
    await call(
      "/admin/packages",
      "POST",
      { ...data, name: `Target ${randomUUID()}` },
      adminCookie,
    ),
    201,
  );
  const widget = {
    id: randomUUID(),
    type: "package",
    x: 0,
    y: 0,
    w: 6,
    h: 4,
    markdown: "",
    media: null,
    alt: "",
    caption: "Recommended",
    autoplay: false,
    packageId: target.id.toUpperCase(),
    package: {
      id: target.id,
      slug: "forged",
      name: "Forged",
      description: "Forged",
      imageUrl: null,
    },
  };
  const sections = [{ id: randomUUID(), title: "Packages", widgets: [widget] }];
  const content = {
    ...data,
    name: `Owner ${randomUUID()}`,
    sections,
  };
  await read(
    await call(
      "/admin/packages",
      "POST",
      {
        ...content,
        sections: [
          { ...sections[0], widgets: [{ ...widget, packageId: randomUUID() }] },
        ],
      },
      adminCookie,
    ),
    400,
  );
  const owner = await read(
    await call("/admin/packages", "POST", content, adminCookie),
    201,
  );
  await read(
    await call(
      `/admin/packages/${target.id.toUpperCase()}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    409,
  );
  const stored = (
    await pool.query("select canvas from packages where id = $1", [owner.id])
  ).rows[0].canvas[0].widgets[0];
  assert.equal(stored.packageId, target.id);
  assert.equal("package" in stored, false);
  const visible = await read(await call(`/packages/${owner.id}`), 200);
  assert.equal(visible.sections[0].widgets[0].package.name, target.name);
  assert.equal(visible.sections[0].widgets[0].package.imageUrl, null);
  await read(
    await call(
      `/admin/packages/${target.id}`,
      "DELETE",
      undefined,
      adminCookie,
    ),
    409,
  );
  const service = await read(
    await call(
      "/admin/services",
      "POST",
      {
        name: `Owner service ${randomUUID()}`,
        description: "Coverage",
        hourlyRatePesos: 500,
        fixedPricePesos: null,
        includedHours: null,
        sections: [data.sections[0], sections[0]],
      },
      adminCookie,
    ),
    201,
  );
  await read(
    await call(`/admin/packages/${owner.id}`, "DELETE", undefined, adminCookie),
    204,
  );
  await read(
    await call(
      `/admin/packages/${target.id}`,
      "DELETE",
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
    204,
  );
  const replacement = await read(
    await call("/admin/packages", "POST", content, adminCookie),
    201,
  );
  await read(
    await call(
      `/admin/packages/${target.id}/archive`,
      "POST",
      undefined,
      adminCookie,
    ),
    200,
  );
  const unavailable = await read(
    await call(`/packages/${replacement.id}`),
    200,
  );
  assert.equal(unavailable.sections[0].widgets[0].package, null);
  const retained = await read(
    await call(
      `/admin/packages/${replacement.id}`,
      "PATCH",
      { ...content, expectedUpdatedAt: replacement.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.equal(retained.sections[0].widgets[0].packageId, target.id);
  assert.equal(retained.sections[0].widgets[0].package, null);
  await read(
    await call(
      "/admin/packages",
      "POST",
      { ...content, name: `New link ${randomUUID()}` },
      adminCookie,
    ),
    400,
  );
});

test("only dedicated thumbnails override defaults across catalog reads and linked cards", async () => {
  for (const kind of ["packages", "services"] as const) {
    const content = {
      ...(kind === "packages"
        ? data
        : {
            description: "A service with a canvas photo",
            hourlyRatePesos: 500,
            fixedPricePesos: null,
            includedHours: null,
            sections: data.sections,
          }),
      name: `Thumbnail policy ${kind} ${randomUUID()}`,
    };
    let saved = await read(
      await call(`/admin/${kind}`, "POST", content, adminCookie),
      201,
    );
    const linkedKind = kind === "packages" ? "package" : "service";
    const owner = await read(
      await call(
        "/admin/packages",
        "POST",
        {
          ...data,
          name: `Thumbnail reference ${randomUUID()}`,
          sections: [
            {
              id: randomUUID(),
              title: "Recommended",
              widgets: [
                {
                  id: randomUUID(),
                  type: linkedKind,
                  x: 0,
                  y: 0,
                  w: 6,
                  h: 4,
                  markdown: "",
                  media: null,
                  alt: "",
                  caption: "",
                  autoplay: false,
                  [`${linkedKind}Id`]: saved.id,
                },
              ],
            },
          ],
        },
        adminCookie,
      ),
      201,
    );

    const verify = async (expected: string | null) => {
      assert.equal(saved.imageUrl, expected);
      assert.equal(
        saved.sections[0].widgets[0].media.url,
        "/images/wedding.jpg",
      );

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
        const linked = await read(
          await call(`/packages/${owner.id}`, "GET", undefined, cookie),
          200,
        );
        assert.equal(
          linked.sections[0].widgets[0][linkedKind].imageUrl,
          expected,
        );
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
              await uploadCanvas(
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
            hourlyRatePesos: 500,
            fixedPricePesos: null,
            includedHours: null,
            sections: data.sections,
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

test("package inclusions retain local terms and legacy add-ons are absent from live packages", async () => {
  const pricing = {
    hourlyRatePesos: 500,
    fixedPricePesos: 2000,
    includedHours: 4,
  };

  const makeService = async (name: string) =>
    createServiceWithPhoto({
      name: `${name} ${randomUUID()}`,
      description: "Actual catalog description",
      ...pricing,
    });

  const included = await makeService("Included");
  const extra = await makeService("Add-on");
  const hourly = await makeService("Offered add-on");
  const widget = {
    id: randomUUID(),
    type: "service",
    x: 0,
    y: 0,
    w: 6,
    h: 4,
    markdown: "",
    media: null,
    alt: "",
    caption: "Included",
    autoplay: false,
    serviceId: included.id,
  };
  const content = {
    ...data,
    name: `Service terms ${randomUUID()}`,
    sections: [
      { id: randomUUID(), title: "Included services", widgets: [widget] },
    ],
  };
  const legacy = await read(
    await call("/admin/packages", "POST", content, adminCookie),
    201,
  );
  assert.equal("serviceTerms" in legacy.sections[0].widgets[0], false);
  assert.equal("addonServices" in legacy, false);
  assert.equal(
    "serviceTerms" in
      (await read(await call(`/packages/${legacy.id}`), 200)).sections[0]
        .widgets[0],
    false,
  );

  const terms = { includedHours: 6, hourlyRatePesos: 350 };
  const sections = [
    { ...content.sections[0], widgets: [{ ...widget, serviceTerms: terms }] },
  ];
  await read(
    await call(
      "/admin/services",
      "POST",
      {
        ...pricing,
        name: `Invalid service terms ${randomUUID()}`,
        description: "Reference only",
        sections,
      },
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      `/admin/services/${included.id}`,
      "PATCH",
      {
        ...pricing,
        name: included.name,
        description: included.description,
        sections,
        expectedUpdatedAt: included.updatedAt,
      },
      adminCookie,
    ),
    400,
  );
  const pkg = await read(
    await call(
      `/admin/packages/${legacy.id}`,
      "PATCH",
      { ...content, sections, expectedUpdatedAt: legacy.updatedAt },
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(pkg.sections[0].widgets[0].serviceTerms, terms);
  assert.deepEqual(pkg.price, legacy.price);
  const storedCanvas = (
    await pool.query("select canvas from packages where id=$1", [pkg.id])
  ).rows[0].canvas;
  assert.deepEqual(storedCanvas[0].widgets[0].serviceTerms, terms);

  const addon = {
    id: randomUUID(),
    serviceId: extra.id,
    hourlyRatePesos: 450,
    fixedPricePesos: 1500,
    includedHours: 5,
  };
  await read(
    await call(
      "/admin/packages",
      "POST",
      { ...content, addonServices: [addon] },
      adminCookie,
    ),
    400,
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
  const endpoint = `/admin/booking-requests/${booking.id}/custom-package`;
  const custom = await read(
    await call(
      endpoint,
      "POST",
      {
        ...content,
        eventDayId: dayId,
        sections,
        sourcePackageId: pkg.id,
        expectedUpdatedAt: pkg.updatedAt,
        expectedBookingUpdatedAt: booking.updatedAt,
      },
      adminCookie,
    ),
    200,
  );
  assert.equal("addonServices" in custom.package, false);
  const oldPackage = { ...custom.package, addonServices: [addon] };
  await pool.query(
    "insert into audit_events(actor_id,action,entity_type,entity_id,metadata,organizer_id) values($1,'booking.custom_package_updated','booking_request',$2,$3::jsonb,$4)",
    [
      await actorIdForCookie(adminCookie),
      booking.id,
      JSON.stringify({ before: oldPackage, after: oldPackage }),
      booking.organizerId,
    ],
  );
  const history = (
    await read(
      await call(
        `/admin/booking-requests/${booking.id}/package-history?eventDayId=${dayId}`,
        "GET",
        undefined,
        adminCookie,
      ),
      200,
    )
  ).history;
  assert.deepEqual(history[0].after.addonServices, [addon]);
  assert.equal("addonServices" in history[1].after, false);
  const live = (
    await read(
      await call(
        `/booking-requests/${booking.id}/package?eventDayId=${dayId}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).package;
  assert.equal("addonServices" in live, false);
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
    sections: [],
  };

  const storefront = (slug: string) => `/organizers/${slug}/catalog`;

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const thumbnail = await read(
    await uploadCanvas(png, "image/png", firstAdmin),
    201,
  );
  const video = await read(
    await uploadCanvas(
      new Uint8Array([
        0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105,
        115, 111, 109,
      ]),
      "video/mp4",
      firstAdmin,
    ),
    201,
  );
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
    await uploadCanvas(png, "image/png", firstAdmin),
    201,
  );
  const otherPhoto = await read(
    await uploadCanvas(png, "image/png", otherAdmin),
    201,
  );

  const sections = (media: typeof ownPhoto) => [
    {
      id: randomUUID(),
      title: "The garden",
      columns: CATALOG_COLUMNS,
      widgets: [
        {
          id: randomUUID(),
          type: "photo",
          x: 0,
          y: 0,
          w: 12,
          h: 5,
          markdown: "",
          media,
          alt: "Garden",
          caption: "",
          autoplay: false,
        },
      ],
    },
  ];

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
      { ...edit, sections: sections(otherPhoto) },
      firstAdmin,
    ),
    400,
  );
  // Publishing no longer needs a canvas photo (the card thumbnail is checked
  // instead), so the invalid publish here uses a video as the card thumbnail.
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
      { ...edit, fixedPricePesos: 12500, sections: sections(ownPhoto) },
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

  await read(
    await call(
      adminDetail,
      "PUT",
      { ...edit, sections: saved.sections },
      firstAdmin,
    ),
    409,
  );
  const publishedChange = {
    ...edit,
    published: true,
    expectedUpdatedAt: saved.updatedAt,
    sections: saved.sections,
  };
  await read(await call(adminDetail, "PUT", publishedChange, otherAdmin), 404);
  const published = await read(
    await call(adminDetail, "PUT", publishedChange, secondEditor),
    200,
  );
  assert.equal(published.fixedPricePesos, 12500);
  const listed = await read(await call(detail), 200);
  assert.equal(listed.pricePesos, 12500);
  assert.equal(listed.location, "Cavite");
  assert.equal(listed.maxGuests, 120);
  assert.equal(listed.sections[0].widgets[0].media.url, ownPhoto.url);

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
        sections: sections(otherPhoto),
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

  const cleared = await read(
    await call(
      adminDetail,
      "PUT",
      {
        ...publishedChange,
        fixedPricePesos: null,
        published: false,
        thumbnailMediaId: null,
        expectedUpdatedAt: published.updatedAt,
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
  assert.equal(reset.imageUrl, null);
  assert.equal(reset.publishedAt, null);
  assert.equal(reset.sections[0].widgets[0].media.url, ownPhoto.url);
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
    read(await uploadCanvas(png, "image/png", cookie, slug), 201);

  const firstThumb = await upload(firstAdmin, first.slug);
  const firstCanvasPhoto = await upload(firstAdmin, first.slug);
  const firstServicePhoto = await upload(firstAdmin, first.slug);
  const linkedPackageThumb = await upload(firstAdmin, first.slug);
  const firstEditorPhoto = await upload(firstEditor, first.slug);
  const secondPhoto = await upload(otherAdmin, second.slug);
  const secondServicePhoto = await upload(otherAdmin, second.slug);

  const photoWidget = (media: unknown) => ({
    id: randomUUID(),
    type: "photo",
    x: 0,
    y: 0,
    w: 6,
    h: 6,
    markdown: "",
    media,
    alt: "Photo",
    caption: "",
  });

  const serviceWidget = (serviceId: string) => ({
    id: randomUUID(),
    type: "service",
    x: 0,
    y: 0,
    w: 6,
    h: 6,
    markdown: "",
    media: null,
    alt: "",
    caption: "",
    serviceId,
  });

  const uploadMedia = (media: { id: string; url: string }) => ({
    id: media.id,
    kind: "image",
    source: "upload",
    url: media.url,
  });

  const packageBody = (
    name: string,
    thumbnailMediaId: string | null | undefined,
    sections: unknown[],
  ) => ({
    name,
    description: "Organizer catalog package",
    maxGuests: 60,
    price: { kind: "fixed", currency: "PHP", amountMinor: 250000 },
    sections,
    thumbnailMediaId,
  });

  const serviceBody = (
    name: string,
    media: { id: string; url: string } | null,
    sections?: unknown[],
  ) => ({
    name,
    description: "Organizer catalog service",
    hourlyRatePesos: 1200,
    fixedPricePesos: null,
    includedHours: null,
    sections:
      sections ??
      (media
        ? [
            {
              id: randomUUID(),
              title: "",
              widgets: [photoWidget(uploadMedia(media))],
            },
          ]
        : []),
    thumbnailMediaId: media?.id ?? null,
  });

  const sharedPackageName = `Shared package ${randomUUID().slice(0, 8)}`;
  const packageSections = [
    {
      id: randomUUID(),
      title: "Gallery",
      widgets: [
        photoWidget(uploadMedia(firstCanvasPhoto)),
        photoWidget({
          kind: "image",
          source: "sample",
          url: "/images/wedding.jpg",
        }),
      ],
    },
  ];

  const missingThumbnail = await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, null, packageSections),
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
        packageBody(sharedPackageName, firstThumb.id, packageSections),
      ),
    }),
    401,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, firstThumb.id, packageSections),
      customerCookie,
      first.slug,
    ),
    403,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, firstThumb.id, packageSections),
      firstAdmin,
      second.slug,
    ),
    403,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, secondPhoto.id, packageSections),
      firstAdmin,
      first.slug,
    ),
    400,
  );
  await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, firstEditorPhoto.id, packageSections),
      firstAdmin,
      first.slug,
    ),
    400,
  );

  const created = await read(
    await organizerCall(
      "/admin/organizer-catalog/packages",
      "POST",
      packageBody(sharedPackageName, firstThumb.id, packageSections),
      firstAdmin,
      first.slug,
    ),
    201,
  );
  assert.equal(created.name, sharedPackageName);
  assert.equal(created.imageUrl, firstThumb.url);
  assert.equal(created.sections[0].widgets[0].media.url, firstCanvasPhoto.url);
  assert.equal(created.sections[0].widgets[1].media.url, "/images/wedding.jpg");
  const packageRow = (
    await pool.query(
      "SELECT organizer_id, published_at FROM packages WHERE id=$1",
      [created.id],
    )
  ).rows[0];
  assert.equal(packageRow.organizer_id, first.id);
  assert.ok(packageRow.published_at);
  const sampleRow = await pool.query(
    "SELECT id FROM media_assets WHERE organizer_id=$1 AND source='sample' AND url=$2",
    [first.id, "/images/wedding.jpg"],
  );
  assert.equal(sampleRow.rowCount, 1);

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
  assert.equal(ownPackage.sections[0].widgets.length, 2);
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
    ...packageBody(sharedPackageName, firstThumb.id, [
      {
        id: randomUUID(),
        title: "Updated gallery",
        widgets: [photoWidget(uploadMedia(firstCanvasPhoto))],
      },
    ]),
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
  assert.equal(
    updatedPackage.sections[0].widgets[0].media.url,
    firstCanvasPhoto.url,
  );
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
      serviceBody(sharedServiceName, null, []),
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
  assert.equal(
    createdService.sections[0].widgets[0].media.url,
    firstServicePhoto.url,
  );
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
        [
          {
            id: randomUUID(),
            title: "Linked service",
            widgets: [serviceWidget(secondService.id)],
          },
        ],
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
        [
          {
            id: randomUUID(),
            title: "Linked service",
            widgets: [serviceWidget(createdService.id)],
          },
        ],
      ),
      firstAdmin,
      first.slug,
    ),
    201,
  );
  assert.equal(
    linkedPackage.sections[0].widgets[0].service.id,
    createdService.id,
  );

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
        hourlyRatePesos: 1500,
        expectedUpdatedAt: createdService.updatedAt,
      },
      firstAdmin,
      first.slug,
    ),
    200,
  );
  assert.equal(updatedService.id, createdService.id);
  assert.equal(updatedService.slug, createdService.slug);
  assert.equal(updatedService.name, `${sharedServiceName} renamed`);
  assert.equal(updatedService.hourlyRatePesos, 1500);
  assert.equal(updatedService.imageUrl, firstServicePhoto.url);
  assert.equal(
    updatedService.sections[0].widgets[0].media.url,
    firstServicePhoto.url,
  );
  assert.equal(
    (
      await pool.query("SELECT organizer_id FROM services WHERE id=$1", [
        createdService.id,
      ])
    ).rows[0].organizer_id,
    first.id,
  );

  const priceOnlyEdit = serviceBody(
    `${sharedServiceName} renamed`,
    firstServicePhoto,
  );
  delete (priceOnlyEdit as { sections?: unknown[] }).sections;
  const savedWithoutSections = await read(
    await organizerCall(
      `/admin/organizer-catalog/services/${createdService.id}`,
      "PUT",
      {
        ...priceOnlyEdit,
        hourlyRatePesos: 1750,
        expectedUpdatedAt: updatedService.updatedAt,
      },
      firstAdmin,
      first.slug,
    ),
    200,
  );
  assert.equal(savedWithoutSections.hourlyRatePesos, 1750);
  assert.equal(
    savedWithoutSections.sections[0].widgets[0].media.url,
    firstServicePhoto.url,
  );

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
      own: savedWithoutSections,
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
});

