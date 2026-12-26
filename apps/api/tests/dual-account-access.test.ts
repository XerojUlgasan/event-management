import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_dual_test_${randomUUID().replaceAll("-", "")}`;

const alpha = "00000000-0000-4000-8000-000000000001";

const beta = randomUUID();

let maintenance: Pool;
let pool: Pool;
let db: typeof import("../src/db/client.js").db;
let app: typeof import("../src/app.js").app;

before(async () => {
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
  );
  maintenance = new Pool({ connectionString: testDatabaseUrl("postgres") });
  await maintenance.query(`CREATE DATABASE "${database}"`);
  pool = new Pool({ connectionString: testDatabaseUrl(database) });
  const migrations = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(migrations, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === "20261205010100_realtime_dual_account_access") {
      await pool.query(
        "create schema if not exists clemora_realtime_access; create function clemora_realtime_access.can_receive_conversation(text) returns boolean language sql as 'select false'",
      );
    }

    await pool.query(
      await readFile(
        new URL(`${entry.name}/migration.sql`, migrations),
        "utf8",
      ),
    );
  }

  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));
  await pool.query(
    "insert into organizers (id, slug, name, published_at) values ($1, 'alpha', 'Alpha', now()), ($2, 'beta', 'Beta', now())",
    [alpha, beta],
  );
});
after(async () => {
  await db?.destroy();
  await pool?.end();

  if (maintenance) {
    await maintenance.query(`DROP DATABASE IF EXISTS "${database}"`);
    await maintenance.end();
  }
});

async function account(role: string, membership?: string) {
  const token = randomUUID();
  const {
    rows: [user],
  } = await pool.query(
    "insert into users (email, role, password_hash) values ($1, $2, 'unused') returning id",
    [`${randomUUID()}@example.test`, role],
  );
  const {
    rows: [session],
  } = await pool.query(
    "insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour') returning id",
    [user.id, hashSessionToken(token)],
  );

  if (membership)
    await pool.query(
      "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'admin')",
      [membership, user.id],
    );

  return {
    id: user.id as string,
    session: session.id as string,
    cookie: `em_session=${token}`,
  };
}

function request(path: string, cookie: string, slug?: string) {
  const headers = new Headers({ cookie });

  if (slug) headers.set("X-Organizer-Slug", slug);

  return app.request(`/v1${path}`, { headers });
}

test("customer and legacy admin identities use ownership and organizer membership independently", async () => {
  const customer = await account("customer", alpha);
  const owner = await account("customer");
  const pendingOwner = await account("customer");
  const admin = await account("admin", beta);
  const stranger = await account("admin");
  const superAdmin = await account("super_admin", alpha);
  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role, activated_at) values ($1, $2, 'owner', now()), ($3, $4, 'owner', null)",
    [alpha, owner.id, beta, pendingOwner.id],
  );
  assert.equal(
    (await request("/organizer-operations/inquiries", owner.cookie, "alpha"))
      .status,
    200,
  );
  assert.equal(
    (
      await request(
        "/organizer-operations/inquiries",
        pendingOwner.cookie,
        "beta",
      )
    ).status,
    200,
  );
  assert.equal(
    (await request("/organizer-workspaces", customer.cookie)).status,
    200,
  );
  assert.equal(
    (await request("/organizer-operations/inquiries", customer.cookie, "alpha"))
      .status,
    200,
  );
  assert.equal(
    (await request("/organizer-operations/inquiries", customer.cookie, "beta"))
      .status,
    403,
  );
  assert.equal(
    (await request("/organizer-operations/inquiries", stranger.cookie)).status,
    403,
  );
  assert.equal(
    (
      await request(
        "/organizer-operations/inquiries",
        superAdmin.cookie,
        "alpha",
      )
    ).status,
    200,
  );
  assert.equal(
    (await request("/booking-requests/mine", admin.cookie)).status,
    200,
  );
  assert.equal(
    (await request("/booking-requests/mine", superAdmin.cookie)).status,
    403,
  );
  const {
    rows: [conversation],
  } = await pool.query(
    "insert into conversations (organizer_id, customer_id) values ($1, $2) returning id",
    [alpha, admin.id],
  );

  await pool.query(
    "insert into messages (conversation_id, sender_id, sender_role, body) values ($1, $2, 'customer', 'Open staff access')",
    [conversation.id, admin.id],
  );

  for (const [actor, expected] of [
    [customer, true],
    [admin, true],
    [owner, true],
    [stranger, false],
    [superAdmin, false],
  ] as const) {
    const claims = JSON.stringify({
      role: "authenticated",
      clemora_scope: "conversation_messages",
      clemora_session_id: actor.session,
      sub: actor.id,
      conversation_id: conversation.id,
    });
    const client = await pool.connect();

    try {
      await client.query("select set_config('request.jwt.claims', $1, false)", [
        claims,
      ]);
      const result = await client.query(
        "select clemora_realtime_access.can_receive_conversation($1) as allowed",
        [`conversation:${conversation.id}`],
      );
      assert.equal(result.rows[0].allowed, expected);
    } finally {
      client.release();
    }
  }

  const {
    rows: [otherConversation],
  } = await pool.query(
    "insert into conversations (organizer_id, customer_id) values ($1, $2) returning id",
    [beta, customer.id],
  );
  const claims = JSON.stringify({
    role: "authenticated",
    clemora_scope: "conversation_messages",
    clemora_session_id: pendingOwner.session,
    sub: pendingOwner.id,
    conversation_id: otherConversation.id,
  });
  const client = await pool.connect();

  try {
    await client.query("select set_config('request.jwt.claims', $1, false)", [
      claims,
    ]);
    const result = await client.query(
      "select clemora_realtime_access.can_receive_conversation($1) as allowed",
      [`conversation:${otherConversation.id}`],
    );
    assert.equal(result.rows[0].allowed, false);
  } finally {
    client.release();
  }
});

test("unpaid onboarding shells do not disable the legacy single-store workspace", async () => {
  const initialAdmin = await account("customer", alpha);
  const onboardingOwner = await account("customer");
  await pool.query(
    "delete from organizer_memberships where organizer_id = $1",
    [beta],
  );
  await pool.query("update organizers set published_at = null where id = $1", [
    beta,
  ]);
  await pool.query(
    "insert into organizer_memberships (user_id, organizer_id, role) values ($1, $2, 'owner')",
    [onboardingOwner.id, beta],
  );
  assert.equal(
    (await request("/admin/booking-requests", initialAdmin.cookie)).status,
    200,
  );
  assert.equal(
    (await request("/admin/booking-requests", initialAdmin.cookie, "beta"))
      .status,
    403,
  );
  await pool.query(
    "update organizer_memberships set activated_at = now() where user_id = $1 and organizer_id = $2",
    [onboardingOwner.id, beta],
  );
  assert.equal(
    (await request("/admin/booking-requests", initialAdmin.cookie)).status,
    403,
  );
});

test("draft organizer catalog is excluded from AI public retrieval", async () => {
  const { searchPublicCatalogData } =
    await import("../src/data/ai/search-public-catalog.js");
  const { getPublicCatalogItemData } =
    await import("../src/data/ai/get-public-catalog-item.js");
  const {
    rows: [published, draft],
  } = await pool.query(
    "insert into services (organizer_id, name, slug, description, base_price_minor) values ($1, 'Visible', 'visible', 'visible', 10000), ($2, 'Hidden', 'hidden', 'hidden', 10000) returning id, organizer_id",
    [alpha, beta],
  );

  const results = await db
    .transaction()
    .execute((trx) => searchPublicCatalogData(trx, { catalogType: "service" }));

  assert.ok(results.some((row) => row.id === published.id));
  assert.ok(!results.some((row) => row.id === draft.id));
  assert.equal(
    await getPublicCatalogItemData(db, {
      catalogType: "service",
      id: draft.id,
    }),
    null,
  );
});

test("Realtime permits organizer assistant discovery only to the owning customer", async () => {
  const organizerId = randomUUID();
  await pool.query(
    "insert into organizers (id, slug, name, published_at) values ($1, 'private-assistant', 'Private assistant', now())",
    [organizerId],
  );
  const customer = await account("customer");
  const staff = await account("admin", organizerId);
  const owner = await account("customer");
  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role, activated_at) values ($1, $2, 'owner', now())",
    [organizerId, owner.id],
  );
  const {
    rows: [privateThread, regularThread],
  } = await pool.query(
    "insert into conversations (organizer_id, customer_id, ai_handoff) values ($1, $2, $3::jsonb), ($1, $2, null) returning id",
    [organizerId, customer.id, JSON.stringify({ visibility: "customer_only" })],
  );
  await pool.query(
    "insert into messages (conversation_id, sender_id, sender_role, body) values ($1, $2, 'admin', 'Earlier staff reply')",
    [regularThread.id, staff.id],
  );
  const client = await pool.connect();

  try {
    for (const [thread, actor, expected] of [
      [privateThread, customer, true],
      [privateThread, staff, false],
      [privateThread, owner, false],
      [regularThread, staff, true],
      [regularThread, owner, true],
    ] as const) {
      await client.query("select set_config('request.jwt.claims', $1, false)", [
        JSON.stringify({
          role: "authenticated",
          clemora_scope: "conversation_messages",
          clemora_session_id: actor.session,
          sub: actor.id,
          conversation_id: thread.id,
        }),
      ]);
      const result = await client.query(
        "select clemora_realtime_access.can_receive_conversation($1) as allowed",
        [`conversation:${thread.id}`],
      );
      assert.equal(result.rows[0].allowed, expected);
    }
  } finally {
    client.release();
  }
});
