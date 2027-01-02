import {
  insertServiceFixture,
  insertPackageServiceFixture,
  revisePackageFixture,
} from "../helpers/catalog-versions.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { hashSessionToken } from "../../src/utils/session.js";
import {
  alphaId,
  betaId,
  pool,
  app,
  db,
  buyer,
  stranger,
  alphaAdmin,
  betaAdmin,
  platformAdmin,
  alphaPackageId,
  betaPackageId,
  alphaServiceId,
  request,
} from "../helpers/organizer-inquiries.js";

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

test("Node and Edge document the organizer showcase routes", async () => {
  const { app: edge } = await import("../../src/edge/server.js");
  const base = "/v1/admin/organizer-catalog";

  for (const server of [app, edge]) {
    const response = await server.request("/openapi.json");
    assert.equal(response.status, 200);
    const { paths } = await response.json();

    for (const [path, method] of [
      ["showcase-media", "post"],
      ["showcases", "post"],
      ["showcases/{id}", "get"],
      ["showcases/{id}", "patch"],
      ["showcases/{id}/publish", "post"],
      ["showcases/{id}/unpublish", "post"],
    ] as const) {
      assert.ok(paths[`${base}/${path}`]?.[method], `${method} ${path}`);
    }

    assert.ok(!paths[`${base}/showcases/{id}`]?.delete);
  }
});

test("organizer showcase drafts, edits, publication and media stay scoped to their owner", async (t) => {
  const base = "/admin/organizer-catalog/showcases";
  async function asset(owner: string, prefix = "showcase-media") {
    const result = await pool.query(
      `insert into media_assets (organizer_id, kind, source, storage_key, mime_type, byte_size)
       values ($1, 'image', 'upload', $2, 'image/png', 100) returning id`,
      [owner, `${prefix}/${randomUUID()}`],
    );

    return result.rows[0].id as string;
  }

  const cover = await asset(alphaId);
  const photo = await asset(alphaId);
  const other = await asset(betaId);
  const privatePhoto = await asset(alphaId, "catalog-media");
  t.after(async () => {
    await pool.query("delete from media_assets where id = $1", [photo]);
    await pool.query(
      "delete from showcase_records where cover_media_id = any($1::uuid[])",
      [[cover, other]],
    );
    await pool.query("delete from media_assets where id = any($1::uuid[])", [
      [cover, other, privatePhoto],
    ]);
  });

  const body = {
    title: "An evening garden reception",
    description: "Family celebration",
    coverMediaId: cover,
    mediaIds: [photo],
  };
  assert.equal((await request(base, undefined, body)).status, 401);
  assert.equal((await request(base, buyer, body)).status, 403);
  assert.equal((await request(base, platformAdmin, body)).status, 403);

  for (const invalid of [other, privatePhoto]) {
    assert.equal(
      (await request(base, alphaAdmin, { ...body, coverMediaId: invalid }))
        .status,
      400,
    );
    assert.equal(
      (await request(base, alphaAdmin, { ...body, mediaIds: [invalid] }))
        .status,
      400,
    );
  }

  const created = await request(base, alphaAdmin, body);
  assert.equal(created.status, 201);
  const draft = await created.json();
  const path = `${base}/${draft.id}`;
  const detail = `/showcase-records/${draft.slug}?id=${draft.id}`;
  assert.equal(draft.publishedAt, null);
  assert.equal(draft.media[0].id, photo);
  assert.equal((await request(detail)).status, 404);
  assert.equal((await request(draft.coverUrl.replace("/v1", ""))).status, 404);
  assert.equal((await request(path, alphaAdmin)).status, 200);
  assert.equal((await request(path, betaAdmin)).status, 404);
  assert.equal(
    (await request(base, alphaAdmin, { ...body, title: "Another reception" }))
      .status,
    409,
  );

  const edit = {
    ...body,
    description: "Dinner at dusk",
    expectedUpdatedAt: draft.updatedAt,
  };
  assert.equal((await request(path, betaAdmin, edit, "PATCH")).status, 404);
  assert.equal(
    (await request(path, alphaAdmin, { ...edit, mediaIds: [other] }, "PATCH"))
      .status,
    400,
  );
  assert.equal((await request(path, alphaAdmin, edit, "PATCH")).status, 200);
  assert.equal((await request(path, alphaAdmin, edit, "PATCH")).status, 409);

  const second = await request(base, betaAdmin, {
    ...body,
    coverMediaId: other,
    mediaIds: [],
  });
  assert.equal(second.status, 201);
  const sameTitle = await second.json();
  assert.equal(sameTitle.slug, draft.slug);
  assert.equal(
    (
      await request(
        `${base}/${sameTitle.id}/publish`,
        betaAdmin,
        undefined,
        "POST",
      )
    ).status,
    200,
  );
  assert.equal((await request(detail)).status, 404);
  assert.equal(
    (await request(`${path}/publish`, betaAdmin, undefined, "POST")).status,
    404,
  );
  assert.equal(
    (await request(`${path}/publish`, alphaAdmin, undefined, "POST")).status,
    200,
  );
  const published = await (await request(detail)).json();
  assert.equal(published.id, draft.id);
  assert.equal(published.description, edit.description);
  assert.ok(published.publishedAt);
  assert.equal(
    (await request(`${path}/unpublish`, betaAdmin, undefined, "POST")).status,
    404,
  );
  assert.equal(
    (await request(`${path}/unpublish`, alphaAdmin, undefined, "POST")).status,
    200,
  );
  assert.equal((await request(detail)).status, 404);
  assert.equal(
    (await request(`/showcase-records/${sameTitle.slug}?id=${sameTitle.id}`))
      .status,
    200,
  );

  const result = await pool.query(
    `select organizer_id, description, published_at from showcase_records where id = $1`,
    [draft.id],
  );
  assert.deepEqual(result.rows, [
    {
      organizer_id: alphaId,
      description: edit.description,
      published_at: null,
    },
  ]);
});

test("organizer catalog returns package service terms and standalone pricing", async () => {
  await insertPackageServiceFixture(db, {
    organizer_id: alphaId,
    package_id: alphaPackageId,
    service_id: alphaServiceId,
    included_pax: 50,
    included_minutes: 180,
    allow_extra_guests: true,
    extra_pax_rate_minor: 5000,
    allow_extra_hours: true,
    extra_hour_rate_minor: 120000,
    sort_order: 0,
  });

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
        addons: [],
        serviceId: alphaServiceId,
        addPriceMinor: 0,
        useStandaloneConfig: false,
        pricingMode: "base_excess",
        rateUnit: null,
        basePriceMinor: 0,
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
          rateUnit: null,
        },
      },
    ]);
  } finally {
    await revisePackageFixture(db, alphaPackageId, {}, (terms) =>
      terms.filter(({ service_id }) => service_id !== alphaServiceId),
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
  const { rows } = await Promise.all([
    insertServiceFixture(db, {
      organizer_id: betaId,
      name: "Other Florals",
      slug: "other-florals",
      description: "Fresh flowers",
      base_price_minor: 30000,
      pricing_mode: "base_excess",
    }),
    insertServiceFixture(db, {
      organizer_id: alphaId,
      name: "Unpriced Florals",
      slug: "unpriced-florals",
      description: "Fresh flowers",
      base_price_minor: 0,
      pricing_mode: "rate",
    }),
  ]).then((rows) => ({ rows }));

  t.after(async () => {
    await pool.query("update services set deleted_at=now() where id=any($1)", [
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
