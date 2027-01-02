import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MAX_CATALOG_SEARCH_LENGTH } from "@event-management/contracts/limits/catalog";
import { reviseServiceFixture } from "../helpers/catalog-versions.js";
import { db, pool, adminCookie, call, data, read, createService } from "../helpers/packages.js";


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
