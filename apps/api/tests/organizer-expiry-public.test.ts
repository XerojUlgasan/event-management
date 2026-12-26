import { findPublicShowcaseMediaData } from "../src/data/showcase-records/find-public-showcase-media.js";
import { findPublicCatalogMediaData } from "../src/data/catalog-media/find-public-catalog-media.js";
import { getBusinessInformationService } from "../src/services/business-information/get-business-information.js";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { searchPublicCatalogData } from "../src/data/ai/search-public-catalog.js";
import {
  createExpiryFixture,
  type ExpiryFixture,
} from "./helpers/expiry-fixture.js";

let f: ExpiryFixture;

before(async () => {
  f = await createExpiryFixture();
});
after(() => f?.close());

test("public listings and AI candidates close on expiry and reopen on renewal", async () => {
  for (const [id, slug] of [
    [f.alphaId, "alpha"],
    [f.betaId, "beta"],
  ]) {
    await f.pool.query(
      "insert into packages (organizer_id, name, slug, max_guests, price, published_at) values ($1,$2,$2,100,10000,now())",
      [id, slug],
    );
    await f.pool.query(
      "insert into services (organizer_id, name, slug, description, base_price_minor, published_at) values ($1,$2,$2,'Test',100000,now())",
      [id, slug],
    );
  }

  const candidates = (kind: "package" | "service", organizerId?: string) =>
    f.db
      .transaction()
      .execute((trx) =>
        searchPublicCatalogData(trx, { catalogType: kind }, organizerId),
      );

  const directory = async () =>
    (await (await f.request("/organizer-directory")).json()).organizers.map(
      (o: { slug: string }) => o.slug,
    );

  const ids = await f.pool.query(
    "select (select id from packages where organizer_id=$1) as package_id, (select id from services where organizer_id=$1) as service_id",
    [f.alphaId],
  );
  const media = await f.pool.query(
    "insert into media_assets (organizer_id,kind,source,storage_key,mime_type,byte_size) values ($1,'image','upload','expiry-test','image/png',9) returning id",
    [f.alphaId],
  );
  const mediaId = media.rows[0].id;
  await f.pool.query(
    "update packages set thumbnail_media_id=$1 where organizer_id=$2",
    [mediaId, f.alphaId],
  );
  await f.pool.query(
    "insert into showcase_records (organizer_id,slug,title,description,cover_media_id,published_at) values ($1,'alpha-showcase','Showcase','Test',$2,now())",
    [f.alphaId, mediaId],
  );
  assert.ok(await findPublicCatalogMediaData(f.db, mediaId));
  assert.ok(await findPublicShowcaseMediaData(f.db, mediaId));
  assert.equal(
    (await f.request("/showcase-records/alpha-showcase")).status,
    200,
  );
  const packageId = ids.rows[0].package_id;
  const serviceId = ids.rows[0].service_id;
  const publicPaths = [
    `/packages/${packageId}`,
    `/packages/slug/alpha`,
    `/services/${serviceId}`,
    `/services/slug/alpha`,
  ];

  for (const path of publicPaths)
    assert.equal((await f.request(path)).status, 200);

  await f.setExpiry(f.alphaId, "1 minute");
  assert.deepEqual(await directory(), ["alpha", "beta"]);

  for (const kind of ["package", "service"] as const)
    assert.equal((await candidates(kind)).length, 2);

  const before = (
    await f.pool.query(
      "select published_at, archived_at from packages where organizer_id=$1",
      [f.alphaId],
    )
  ).rows;
  await f.setExpiry(f.alphaId, "-1 second");
  assert.deepEqual(await directory(), ["beta"]);
  assert.equal(
    (await f.request("/public/organizers/alpha/details")).status,
    404,
  );
  assert.equal((await f.request("/organizers/alpha/catalog")).status, 404);
  assert.equal(await findPublicCatalogMediaData(f.db, mediaId), undefined);
  assert.equal(await findPublicShowcaseMediaData(f.db, mediaId), undefined);
  assert.equal(
    (await f.request("/showcase-records/alpha-showcase")).status,
    404,
  );
  assert.equal(
    (await (await f.request("/showcase-records")).json()).showcases.length,
    0,
  );

  for (const path of publicPaths)
    assert.equal((await f.request(path)).status, 404);

  assert.deepEqual(
    (await (await f.request("/packages")).json()).packages.map(
      (p: { name: string }) => p.name,
    ),
    ["beta"],
  );
  assert.deepEqual(
    (await (await f.request("/services")).json()).services.map(
      (p: { name: string }) => p.name,
    ),
    ["beta"],
  );

  for (const kind of ["package", "service"] as const) {
    assert.deepEqual(
      (await candidates(kind)).map((r) => r.name),
      ["beta"],
    );
    assert.equal((await candidates(kind, f.alphaId)).length, 0);
    assert.equal((await candidates(kind, f.betaId)).length, 1);
  }

  await f.setExpiry(f.alphaId, "1 month");
  assert.deepEqual(await directory(), ["alpha", "beta"]);
  assert.deepEqual(
    (
      await f.pool.query(
        "select published_at, archived_at from packages where organizer_id=$1",
        [f.alphaId],
      )
    ).rows,
    before,
  );
});

test("public business and profile hide on expiry while platform and admin retain access", async () => {
  await f.pool.query(
    "insert into business_information (organizer_id, information) values ($1, $2::jsonb)",
    [f.alphaId, JSON.stringify({ about: { name: "Alpha Company" } })],
  );
  await f.pool.query(
    "insert into ai_agent_settings (id,organizer_id,display_name,greeting) values (1,$1,'Alpha Assistant','Hello')",
    [f.alphaId],
  );
  const { cookie } = await f.session("Platform", "super_admin");
  await f.setExpiry(f.alphaId, "1 month");
  const originalInfo = await (await f.request("/business-information")).json();
  const originalProfile = await (await f.request("/ai/agent-profile")).json();
  assert.equal(originalInfo.information.about.name, "Alpha Company");
  assert.equal(originalProfile.displayName, "Alpha Assistant");
  await f.setExpiry(f.alphaId, "-1 second");
  assert.equal(
    (await (await f.request("/business-information")).json()).information.about
      .name,
    "",
  );
  assert.deepEqual(await (await f.request("/ai/agent-profile")).json(), {
    displayName: "Assistant",
    greeting: null,
  });
  assert.equal(
    (await getBusinessInformationService(f.db)).information.about.name,
    "Alpha Company",
  );
  const orgs = await f.request("/platform/organizers", { cookie });
  const subscriptions = await f.request("/platform/subscriptions", { cookie });
  assert.equal(orgs.status, 200);
  assert.equal(subscriptions.status, 200);
  assert.ok(
    (await orgs.json()).organizers.some(
      (o: { id: string }) => o.id === f.alphaId,
    ),
  );
  assert.ok(
    (await subscriptions.json()).subscriptions.some(
      (o: { organizerId: string }) => o.organizerId === f.alphaId,
    ),
  );
  await f.setExpiry(f.alphaId, "1 month");
  assert.deepEqual(
    await (await f.request("/business-information")).json(),
    originalInfo,
  );
  assert.deepEqual(
    await (await f.request("/ai/agent-profile")).json(),
    originalProfile,
  );
});
