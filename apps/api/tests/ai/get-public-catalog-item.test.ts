import { submitFixtureWithPackage } from "../helpers/submitted-inquiry.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import {
  provisionTestOrganizer,
  testOrganizerOptions,
} from "../helpers/test-organizer.js";
import type { DB } from "../../src/db/types.js";
import {
  getPublicCatalogItemInputSchema,
  getPublicCatalogItemService,
  PublicCatalogItemNotFound,
} from "../../src/services/ai/get-public-catalog-item.js";
import { encodePageCursor } from "../../src/utils/pagination.js";

const database = `em_catalog_detail_${randomUUID().replaceAll("-", "")}`;

let admin: Pool | undefined;
let db: Kysely<DB>;

before(async () => {
  const host = process.env.DB_HOST ?? "localhost";
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host));
  const connection = {
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  admin = new Pool({ ...connection, database: process.env.DB_NAME });
  await admin.query(`CREATE DATABASE "${database}"`);
  const pool = new Pool({
    ...connection,
    database,
    options: testOrganizerOptions,
  });
  db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
  const root = new URL("../../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(root, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name)))
    await pool.query(
      await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
    );

  await provisionTestOrganizer(pool);
});
after(async () => {
  await db?.destroy();

  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
  }
});

test("returns current public structured facts with visibility gates", async () => {
  const service = await db
    .insertInto("services")
    .values({
      name: "Music",
      slug: "music",
      description: "Current service",
      pricing_mode: "base_excess",
      base_price_minor: "50000",
      included_minutes: 180,
      extra_hour_rate_minor: "10000",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const hidden = await db
    .insertInto("packages")
    .values({
      name: "Archived secret",
      slug: "archived-secret",
      description: "",
      price: 100,
      max_guests: 5,
      archived_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const pkg = await db
    .insertInto("packages")
    .values({
      name: "Celebration",
      slug: "celebration",
      description: "Current package",
      price: 1200,
      max_guests: 50,
      contents: JSON.stringify({
        inclusions: [
          { type: "service", service_id: service.id, pax: 40, minutes: 120 },
          { type: "item", name: "Chairs", quantity: 50, unit: "item" },
          { type: "note", text: "Welcome drinks" },
        ],
        exclusions: ["Transport"],
      }),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const customer = await db
    .insertInto("users")
    .values({
      email: `${randomUUID()}@example.test`,
      password_hash: "unused",
      role: "customer",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const booking = await submitFixtureWithPackage(db, customer.id, pkg.id);
  const privatePackage = await db
    .insertInto("packages")
    .values({
      name: "Private",
      slug: `private-${randomUUID()}`,
      description: "",
      price: 100,
      max_guests: 5,
      package_type: "custom",
      custom_for_booking_request_id: booking.id,
      published_at: null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await assert.rejects(
    getPublicCatalogItemService({
      db,
      input: { catalogType: "package", id: privatePackage.id },
    }),
    PublicCatalogItemNotFound,
  );
  const result = await getPublicCatalogItemService({
    db,
    input: { catalogType: "package", id: pkg.id },
  });
  assert.match(result.markdown, /Price: PHP 1200 per package/);
  assert.match(result.markdown, /Capacity: 50 guests/);
  assert.match(
    result.markdown,
    /Included service: Music — pax: 40 — minutes: 120/,
  );
  assert.match(result.markdown, /Included item: Chairs — 50 item/);
  assert.match(result.markdown, /Note: Welcome drinks/);
  assert.match(result.markdown, /Exclusions:\n- Transport/);
  assert.equal(result.nextCursor, null);
  const serviceDetail = await getPublicCatalogItemService({
    db,
    input: { catalogType: "service", id: service.id },
  });
  assert.match(
    serviceDetail.markdown,
    /Base price: PHP 500[\s\S]*Included minutes: 180[\s\S]*Extra hour rate: PHP 100 per hour/,
  );
  await db
    .updateTable("services")
    .set({ archived_at: new Date() })
    .where("id", "=", service.id)
    .execute();
  const archivedReference = await getPublicCatalogItemService({
    db,
    input: { catalogType: "package", id: pkg.id },
  });
  assert.ok(
    archivedReference.markdown.includes(
      `Included service ID: ${service.id} (details unavailable)`,
    ),
  );
  assert.doesNotMatch(archivedReference.markdown, /Included service: Music/);
  await assert.rejects(
    getPublicCatalogItemService({
      db,
      input: { catalogType: "package", id: hidden.id },
    }),
    PublicCatalogItemNotFound,
  );
  await assert.rejects(
    getPublicCatalogItemService({
      db,
      input: { catalogType: "package", id: service.id },
    }),
    PublicCatalogItemNotFound,
  );
  assert.equal(
    getPublicCatalogItemInputSchema.safeParse({
      catalogType: "package",
      id: pkg.id,
      extra: true,
    }).success,
    false,
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    getPublicCatalogItemService({
      db,
      input: { catalogType: "package", id: pkg.id },
      abortSignal: controller.signal,
    }),
  );
});

test("continuations retain Unicode text, stay bounded, and reject stale or forged cursors", async () => {
  const content = '😀"\\\t'.repeat(3500);
  const linked = await db
    .insertInto("services")
    .values({
      name: "Linked",
      slug: "linked",
      description: "",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const pkg = await db
    .insertInto("packages")
    .values({
      name: "Long",
      slug: "long",
      description: content,
      price: 50,
      max_guests: 5,
      contents: JSON.stringify({
        inclusions: [{ type: "service", service_id: linked.id }],
        exclusions: [],
      }),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const input = { catalogType: "package" as const, id: pkg.id };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("Unexpected provider call");
  };
  let result;

  try {
    result = await getPublicCatalogItemService({ db, input });
  } finally {
    globalThis.fetch = originalFetch;
  }

  const initialCursor = result.nextCursor;
  assert.ok(initialCursor);
  let document = result.markdown.replace(
    /\n\n---\nComplete: false\nNext cursor: [^\n]+$/,
    "",
  );

  while (result.nextCursor) {
    result = await getPublicCatalogItemService({
      db,
      input: { ...input, cursor: result.nextCursor },
    });
    assert.ok(
      Buffer.byteLength(JSON.stringify(result, null, 2), "utf8") <= 32 * 1024,
    );
    document += result.markdown
      .replace(/^Continuation of package [^\n]+\n\n/, "")
      .replace(
        /\n\n---\nComplete: (?:true|false)(?:\nNext cursor: [^\n]+)?$/,
        "",
      );
  }

  assert.ok(document.includes(content));
  // The long description comes before the price, pushing it to a later page.
  assert.match(document, /Price: PHP 50 per package/);
  const parsedCursor = JSON.parse(
    Buffer.from(initialCursor, "base64url").toString("utf8"),
  );

  for (const offset of [1, 1000000]) {
    const cursor = encodePageCursor(parsedCursor.scope, { offset });
    await assert.rejects(
      getPublicCatalogItemService({ db, input: { ...input, cursor } }),
      (error: unknown) =>
        error instanceof Error && "status" in error && error.status === 400,
    );
  }

  await assert.rejects(
    getPublicCatalogItemService({ db, input: { ...input, cursor: "invalid" } }),
  );
  await assert.rejects(
    getPublicCatalogItemService({
      db,
      input: { ...input, cursor: encodePageCursor("wrong", { offset: 4000 }) },
    }),
  );
  await db
    .updateTable("services")
    .set({ name: "Updated linked" })
    .where("id", "=", linked.id)
    .execute();
  await assert.rejects(
    getPublicCatalogItemService({
      db,
      input: { ...input, cursor: initialCursor },
    }),
  );
});
