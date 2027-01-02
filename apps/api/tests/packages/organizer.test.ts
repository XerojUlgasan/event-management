import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashSessionToken } from "../../src/utils/session.js";
import { testOrganizerId } from "../helpers/test-organizer.js";
import { setTestConfig } from "../helpers/set-test-config.js";
import { activateOrganizerSubscription } from "../helpers/activate-organizer-subscription.js";
import { insertVenueFixture, insertDayPackageFixture, insertDayVenueFixture } from "../helpers/catalog-versions.js";
import { type Pinnable, app, db, pool, adminCookie, customerCookie, call, data, read, packageService, uploadCatalogMedia, mediaStorageRecord } from "../helpers/packages.js";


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

  const { app: edge } = await import("../../src/edge/server.js");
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
