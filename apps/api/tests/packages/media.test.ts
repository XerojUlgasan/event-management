import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashSessionToken } from "../../src/utils/session.js";
import { testOrganizerId } from "../helpers/test-organizer.js";
import { insertServiceFixture } from "../helpers/catalog-versions.js";
import { app, db, pool, adminCookie, customerCookie, otherCustomerCookie, store, call, saveDaySelections, sendDayQuotation, data, read, servicePricing, packageService, createService, uploadCatalogMedia, mediaStorageRecord } from "../helpers/packages.js";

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
  const stored = store.images.get(storageObjectPath(key));
  assert.ok(stored, `Storage object is missing at ${key}`);
  assert.equal(stored.contentType, contentType);
  assert.deepEqual(stored.bytes, Buffer.from(bytes));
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
  assert.equal(store.images.has(storageObjectPath(pendingPhotoKey)), false);
  assert.equal(store.images.has(storageObjectPath(pendingThumbnailKey)), false);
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
    await import("../../src/services/catalog-media/cleanup-stale-catalog-media.js");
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
    await import("../../src/services/catalog-media/promote-catalog-media.js");
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const media = await read(await uploadCatalogMedia(png, "image/png"), 201);
  const pendingKey = `pending/${await actorIdForCookie(adminCookie)}/${media.id}.png`;
  const content = {
    ...data,
    name: `Promotion retry ${randomUUID()}`,
    galleryMediaIds: [media.id],
  };

  let saved: any;
  store.controls.failWrites = true;

  try {
    saved = await read(
      await call("/admin/packages", "POST", content, adminCookie),
      201,
    );
  } finally {
    store.controls.failWrites = false;
  }

  const destinationKey = `packages/${saved.id}/images/${media.id}.png`;
  assert.equal((await mediaStorageRecord(media.id)).storage_key, pendingKey);
  assertStoredMedia(pendingKey, png, "image/png");
  assert.equal(store.images.has(storageObjectPath(destinationKey)), false);

  let promotionResult: unknown;
  store.controls.beforeGet = {
    path: storageObjectPath(pendingKey),
    callback: async () => {
      promotionResult = await promoteOwnerCatalogMediaService(db, {
        kind: "package",
        id: saved.id,
      });
    },
  };
  const readDuringMove = await app.request(media.url);
  assert.equal(store.controls.beforeGet, undefined);
  assert.ok(promotionResult !== undefined);
  assert.equal(readDuringMove.status, 200);
  assert.deepEqual(new Uint8Array(await readDuringMove.arrayBuffer()), png);
  assert.equal(
    (await mediaStorageRecord(media.id)).storage_key,
    destinationKey,
  );
  assertStoredMedia(destinationKey, png, "image/png");
  assert.equal(store.images.has(storageObjectPath(pendingKey)), false);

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
  store.controls.failWrites = true;

  try {
    noSuchKeyPackage = await read(
      await call("/admin/packages", "POST", noSuchKeyContent, adminCookie),
      201,
    );
  } finally {
    store.controls.failWrites = false;
  }

  const noSuchKeyDestinationKey = `packages/${noSuchKeyPackage.id}/images/${noSuchKeyMedia.id}.png`;
  assert.equal(
    (await mediaStorageRecord(noSuchKeyMedia.id)).storage_key,
    noSuchKeyPendingKey,
  );
  assertStoredMedia(noSuchKeyPendingKey, png, "image/png");
  store.controls.beforeGet = {
    path: storageObjectPath(noSuchKeyPendingKey),
    callback: () =>
      promoteOwnerCatalogMediaService(db, {
        kind: "package",
        id: noSuchKeyPackage.id,
      }).then(() => undefined),
  };
  let noSuchKeyRead: Response;
  store.controls.missingGetWithCode = true;

  try {
    noSuchKeyRead = await app.request(noSuchKeyMedia.url);
  } finally {
    store.controls.missingGetWithCode = false;
  }

  assert.equal(store.controls.beforeGet, undefined);
  assert.equal(noSuchKeyRead!.status, 200);
  assert.deepEqual(new Uint8Array(await noSuchKeyRead!.arrayBuffer()), png);
  assert.equal(
    (await mediaStorageRecord(noSuchKeyMedia.id)).storage_key,
    noSuchKeyDestinationKey,
  );
  assert.equal(store.images.has(storageObjectPath(noSuchKeyPendingKey)), false);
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
  store.controls.failDeletes = true;

  try {
    retainedPackage = await read(
      await call("/admin/packages", "POST", retainedContent, adminCookie),
      201,
    );
  } finally {
    store.controls.failDeletes = false;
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
  assert.equal(store.images.has(storageObjectPath(retainedPendingKey)), false);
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
  assert.equal(store.images.has(storageObjectPath(pendingKey)), false);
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

test("catalog transport boundaries are enforced", async () => {
  const { CATALOG_JSON_BODY_LIMIT_BYTES } =
    await import("../../src/constants/http.js");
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
    store.images.has(storageObjectPath(`pending/${adminId}/${photo.id}.png`)),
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
    store.images.has(storageObjectPath(`pending/${adminId}/${media.id}.png`)),
    false,
  );
  assert.equal(
    store.images.has(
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
  assert.equal(store.images.has(storageObjectPath(sourceMediaKey)), false);
  assert.equal(store.images.has(storageObjectPath(sourceThumbnailKey)), false);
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
    await import("../../src/services/catalog-media/cleanup-stale-catalog-media.js");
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
