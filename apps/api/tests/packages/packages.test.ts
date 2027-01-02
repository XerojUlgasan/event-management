import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { insertVenueFixture } from "../helpers/catalog-versions.js";
import { app, db, pool, adminCookie, customerCookie, otherCustomerCookie, call, saveDaySelections, sendDayQuotation, data, read, servicePricing, ownSettings, packageService, createService, uploadCatalogMedia } from "../helpers/packages.js";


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
