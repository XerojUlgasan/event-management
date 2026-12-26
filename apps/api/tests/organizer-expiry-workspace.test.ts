import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  createExpiryFixture,
  type ExpiryFixture,
} from "./helpers/expiry-fixture.js";

let f: ExpiryFixture;

before(async () => {
  f = await createExpiryFixture();
});
after(() => f?.close());

test("management endpoints reject expired memberships before handlers and reopen on renewal", async () => {
  const owner = await f.session("workspace-owner", "customer", {
    id: f.alphaId,
    role: "owner",
  });
  const outsider = await f.session("workspace-outsider");
  await f.setExpiry(f.alphaId, "-1 second");
  const paths = [
    "/organizer-operations/overview",
    "/admin/organizer-catalog",
    "/admin/organizer-catalog/packages",
    "/admin/organizer-catalog/services",
    "/admin/venues",
    "/admin/catalog-media",
    "/organizer-workspaces/alpha/details",
    "/organizer-workspaces/alpha/supporting-documents",
  ];
  const tables = [
    "packages",
    "services",
    "venues",
    "media_assets",
    "supporting_documents",
    "showcase_records",
  ];

  const counts = async () =>
    Promise.all(
      tables.map(
        async (table) =>
          (await f.pool.query(`select count(*)::int as n from ${table}`))
            .rows[0].n,
      ),
    );

  const beforeCounts = await counts();

  for (const path of paths) {
    const options = {
      cookie: owner.cookie,
      headers: { "X-Organizer-Slug": "alpha" },
    };

    for (const method of ["GET", "POST"]) {
      const response = await f.request(path, {
        ...options,
        method,
        ...(method === "POST" ? { body: {} } : {}),
      });
      assert.equal(response.status, 403, `${method} ${path}`);
      assert.equal(
        (await response.json()).code,
        "subscription_expired",
        `${method} ${path}`,
      );
    }
  }

  const originalFetch = globalThis.fetch;
  let storageCalls = 0;
  globalThis.fetch = async () => {
    storageCalls++;
    throw new Error("unexpected storage call");
  };

  try {
    for (const path of [
      "/admin/catalog-media",
      "/organizer-workspaces/alpha/supporting-documents",
    ]) {
      const form = new FormData();
      form.append(
        "file",
        new File(["test"], "test.pdf", { type: "application/pdf" }),
      );
      const response = await f.app.request(`/v1${path}`, {
        method: "POST",
        headers: { cookie: owner.cookie, "X-Organizer-Slug": "alpha" },
        body: form,
      });
      assert.equal(response.status, 403, path);
      assert.equal((await response.json()).code, "subscription_expired", path);
    }

    assert.equal(storageCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(await counts(), beforeCounts);
  const denied = await f.request("/organizer-operations/overview", {
    cookie: outsider.cookie,
    headers: { "X-Organizer-Slug": "alpha" },
  });
  assert.equal(denied.status, 403);
  assert.notEqual((await denied.json()).code, "subscription_expired");
  await f.setExpiry(f.alphaId, "1 month");
  const renewed = await f.request("/admin/organizer-catalog", {
    cookie: owner.cookie,
    headers: { "X-Organizer-Slug": "alpha" },
  });
  assert.equal(renewed.status, 200);
});

test("other organizers and existing work remain accessible", async () => {
  const owner = await f.session("second-owner", "customer", {
    id: f.betaId,
    role: "owner",
  });
  const alpha = await f.session("alpha-owner", "customer", {
    id: f.alphaId,
    role: "admin",
  });
  await f.setExpiry(f.alphaId, "-1 second");
  const beta = await f.request("/admin/organizer-catalog", {
    cookie: owner.cookie,
    headers: { "X-Organizer-Slug": "beta" },
  });
  assert.equal(beta.status, 200);

  for (const path of [
    "/organizer-operations/subscription",
    "/organizer-operations/inquiries",
    "/organizer-operations/conversation-inbox",
    "/organizer-operations/quotations",
    "/organizer-operations/schedule",
  ]) {
    const res = await f.request(path, {
      cookie: alpha.cookie,
      headers: { "X-Organizer-Slug": "alpha" },
    });
    assert.notEqual((await res.json()).code, "subscription_expired", path);
  }
});

test("legacy admin guards apply after single-store authorization", async () => {
  await f.pool.query(
    "delete from organizer_memberships where organizer_id = $1",
    [f.betaId],
  );
  await f.pool.query("delete from organizers where id = $1", [f.betaId]);
  const admin = await f.session("legacy-owner", "admin", {
    id: f.alphaId,
    role: "admin",
  });
  await f.setExpiry(f.alphaId, "-1 second");

  for (const path of [
    "/admin/packages",
    "/admin/services",
    "/admin/showcase-media",
    "/admin/showcase-records",
    "/admin/business-information",
    "/admin/ai/agent-settings",
    "/admin/ai/documents",
    "/admin/ai/knowledge",
  ]) {
    for (const method of ["GET", "POST"]) {
      const res = await f.request(path, {
        cookie: admin.cookie,
        method,
        ...(method === "POST" ? { body: {} } : {}),
      });
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(
        (await res.json()).code,
        "subscription_expired",
        `${method} ${path}`,
      );
    }
  }
});
