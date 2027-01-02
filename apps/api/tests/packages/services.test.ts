import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { app, pool, adminCookie, customerCookie, otherCustomerCookie, call, data, read, servicePricing, ownSettings, packageService, createService } from "../helpers/packages.js";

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
