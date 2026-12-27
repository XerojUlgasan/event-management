import { sql } from "kysely";
import { testOrganizerId } from "../helpers/test-organizer.js";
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
  getMyPackageInputSchema,
  getMyPackageService,
} from "../../src/services/ai/get-my-package.js";

const database = `em_proposal_${randomUUID().replaceAll("-", "")}`;

let admin: Pool;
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
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});

async function user() {
  return (
    await db
      .insertInto("users")
      .values({
        email: `${randomUUID()}@example.test`,
        password_hash: "unused",
        role: "customer",
      })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
}

async function booking(
  customerId: string,
  selected: { id: string; name: string } | null,
) {
  const booking = await db
    .insertInto("booking_requests")
    .values({
      organizer_id: testOrganizerId,
      customer_id: customerId,
      contact_name: "Customer",
      phone_number: "09123456789",
      event_type: "Wedding",
      time_zone: "Asia/Manila",
      submitted_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const day = await db
    .insertInto("event_days")
    .values({ booking_request_id: booking.id, event_date: "2099-01-01" })
    .returning("id")
    .executeTakeFirstOrThrow();

  if (selected)
    await db
      .insertInto("event_days_package")
      .values({
        event_day_id: day.id,
        package_id: selected.id,
        added_by: "customer",
        notes: null,
      })
      .execute();

  return booking.id;
}

async function conversation(
  customerId: string,
  bookingRequestId: string | null = null,
) {
  return (
    await db
      .insertInto("conversations")
      .values({
        organizer_id: testOrganizerId,
        customer_id: customerId,
        booking_request_id: bookingRequestId,
      })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
}

test("proposal is scoped to the authenticated conversation and reads current private contents without truncation", async () => {
  const customerId = await user();
  const otherId = await user();
  const catalog = await db
    .insertInto("packages")
    .values({
      slug: `catalog-${randomUUID()}`,
      name: "Original catalog",
      description: "Original",
      price: 1000,
      max_guests: 100,
    })
    .returning(["id", "name"])
    .executeTakeFirstOrThrow();
  const bookingId = await booking(customerId, catalog);
  const conversationId = await conversation(customerId, bookingId);
  const original = await getMyPackageService({
    db,
    customerId,
    conversationId,
  });
  assert.equal(original.status, "found");

  if (original.status !== "found") throw new Error("Expected catalog proposal");

  assert.equal(original.proposals[0]!.proposal.packageType, "catalog");
  assert.equal(original.proposals[0]!.proposal.name, "Original catalog");
  const otherConversation = await conversation(customerId);
  const otherBooking = await booking(otherId, catalog);
  const foreignConversation = await conversation(otherId, otherBooking);
  const service = await db
    .insertInto("services")
    .values({
      slug: `service-${randomUUID()}`,
      name: "Linked service",
      description: "",
      base_price_minor: "5000",
      pricing_mode: "base_excess",
      included_pax: 30,
      included_minutes: 180,
      extra_pax_rate_minor: "100",
      extra_hour_rate_minor: "100",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const note = "😀".repeat(500) + "é".repeat(1000);
  const contents = {
    inclusions: [{ type: "note" as const, text: note }],
    exclusions: ["Transport"],
  };
  const updatedAt = new Date("2098-01-01T00:00:00.000Z");
  const custom = await db
    .insertInto("packages")
    .values({
      slug: `custom-${randomUUID()}`,
      name: "Private proposal",
      description: "Prepared details",
      price: 1250,
      max_guests: 80,
      package_type: "custom",
      custom_for_booking_request_id: bookingId,
      published_at: null,
      updated_at: updatedAt,
      contents: JSON.stringify(contents),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("package_services")
    .values({
      organizer_id: testOrganizerId,
      package_id: custom.id,
      service_id: service.id,
      included_pax: 40,
      included_minutes: 240,
      allow_extra_guests: true,
      extra_pax_rate_minor: "170",
      allow_extra_hours: true,
      extra_hour_rate_minor: "180",
    })
    .execute();
  const unselected = await getMyPackageService({
    db,
    customerId,
    conversationId,
  });
  assert.equal(unselected.proposals[0]?.proposal.name, "Original catalog");
  await db
    .updateTable("event_days_package")
    .set({ package_id: custom.id, added_by: "organizer" })
    .where(
      "event_day_id",
      "in",
      db
        .selectFrom("event_days")
        .select("id")
        .where("booking_request_id", "=", bookingId),
    )
    .execute();
  const result = await getMyPackageService({ db, customerId, conversationId });
  assert.equal(result.status, "found");

  if (result.status !== "found") throw new Error("Expected proposal");

  assert.equal(result.proposals[0]!.proposal.packageType, "custom");
  assert.equal(result.proposals[0]!.proposal.name, "Private proposal");
  const { getBookingDetailsService } =
    await import("../../src/services/ai/get-my-booking-facts.js");
  const details = await getBookingDetailsService({
    db,
    customerId,
    conversationId,
  });
  assert.equal(details.status, "found");

  if (details.status !== "found") throw new Error("Expected booking details");

  assert.equal(
    details.bookingRequest.eventDays[0]?.packageName,
    "Private proposal",
  );
  assert.equal(result.proposals[0]!.date, "2099-01-01");
  assert.equal(result.proposals[0]!.proposal.description, "Prepared details");
  assert.equal(result.proposals[0]!.proposal.maxGuests, 80);
  assert.deepEqual(result.proposals[0]!.proposal.price, {
    kind: "fixed",
    currency: "PHP",
    amountMinor: 125000,
  });
  assert.equal(
    result.proposals[0]!.proposal.updatedAt,
    updatedAt.toISOString(),
  );
  assert.equal("addonServices" in result.proposals[0]!.proposal, false);
  assert.deepEqual(result.proposals[0]!.proposal.contents, contents);
  const includedService = result.proposals[0]!.proposal.services[0];
  assert.equal(includedService?.serviceId, service.id);
  assert.equal(includedService?.includedPax, 40);
  assert.equal(includedService?.includedMinutes, 240);
  assert.equal(includedService?.extraPaxRateMinor, 170);
  assert.equal(includedService?.extraHourRateMinor, 180);
  assert.equal("sections" in result.proposals[0]!.proposal, false);
  assert.deepEqual(
    await getMyPackageService({
      db,
      customerId,
      conversationId: otherConversation,
    }),
    { status: "no_linked_request", proposals: [] },
  );
  await assert.rejects(
    getMyPackageService({
      db,
      customerId,
      conversationId: foreignConversation,
    }),
  );
  const mismatchedBooking = await booking(otherId, catalog);
  const mismatchedConversation = await conversation(
    customerId,
    mismatchedBooking,
  );
  await assert.rejects(
    getMyPackageService({
      db,
      customerId,
      conversationId: mismatchedConversation,
    }),
  );
  await db
    .updateTable("packages")
    .set({
      name: "Saved edit",
      contents: JSON.stringify({
        inclusions: [{ type: "note", text: "Edited text" }],
        exclusions: [],
      }),
    })
    .where("id", "=", custom.id)
    .execute();
  const refreshed = await getMyPackageService({
    db,
    customerId,
    conversationId,
  });
  assert.equal(refreshed.status, "found");

  if (refreshed.status !== "found")
    throw new Error("Expected updated proposal");

  assert.equal(refreshed.proposals[0]!.proposal.name, "Saved edit");
  assert.deepEqual(refreshed.proposals[0]!.proposal.contents.inclusions, [
    { type: "note", text: "Edited text" },
  ]);
});

test("unprepared inquiries and strict empty input are explicit", async () => {
  const customerId = await user();
  const bookingId = await booking(customerId, null);
  const conversationId = await conversation(customerId, bookingId);
  assert.deepEqual(
    await getMyPackageService({ db, customerId, conversationId }),
    { status: "proposal_not_prepared", proposals: [] },
  );
  assert.equal(getMyPackageInputSchema.safeParse({}).success, true);

  for (const input of [
    { conversationId },
    { customerId },
    { bookingId },
    { packageId: randomUUID() },
  ])
    assert.equal(getMyPackageInputSchema.safeParse(input).success, false);

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    getMyPackageService({
      db,
      customerId,
      conversationId,
      abortSignal: controller.signal,
    }),
  );
});

test("booking facts omit private service notes and read each day's saved quotation", async () => {
  const customerId = await user();
  const otherId = await user();
  const bookingId = await booking(customerId, null);
  const conversationId = await conversation(customerId, bookingId);
  const first = await db
    .selectFrom("event_days")
    .select("id")
    .where("booking_request_id", "=", bookingId)
    .executeTakeFirstOrThrow();
  const second = await db
    .insertInto("event_days")
    .values({
      booking_request_id: bookingId,
      event_date: "2099-01-02",
      notes: "PRIVATE_DAY_NOTE",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const service = await db
    .insertInto("services")
    .values({
      organizer_id: testOrganizerId,
      name: "Music",
      slug: `music-${randomUUID()}`,
      description: "Music",
      pricing_mode: "base_excess",
      base_price_minor: "500000",
      included_minutes: 240,
      extra_hour_rate_minor: "50000",
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const header = await db
    .insertInto("booking_quotations")
    .values({ booking_request_id: bookingId, version: 1, created_by: otherId })
    .returning("id")
    .executeTakeFirstOrThrow();

  for (const [day, hours] of [
    [first, 6],
    [second, 3],
  ] as const) {
    await db
      .insertInto("event_days_services")
      .values({
        event_day_id: day.id,
        service_id: service.id,
        requested_hours: hours,
        added_by: "organizer",
        notes: "PRIVATE_SERVICE_NOTE",
      })
      .execute();
    const quote = await db
      .insertInto("event_days_quotations")
      .values({
        event_day_id: day.id,
        booking_quotation_id: header.id,
        reviewed_at: new Date(),
        day_snapshot: JSON.stringify({
          eventDate: day.id === first.id ? "2099-01-01" : "2099-01-02",
          guestCount: null,
          startsAt: null,
          endsAt: null,
          setup: null,
        }),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("event_days_quotations_items")
      .values({
        quotation_id: quote.id,
        part: "base",
        item_type: "service",
        service_id: service.id,
        name: "Original music",
        // The saved line amount already includes hours past the included four.
        fixed_price_minor: hours > 4 ? 600000 : 500000,
        total_hours: hours,
        sort_order: 0,
      })
      .execute();
  }

  await sql`update event_days set decision_at=now(), decision_by=${otherId}::uuid,
    decision_snapshot=public.event_day_decision_scope(id) where booking_request_id=${bookingId}::uuid`.execute(
    db,
  );

  await db
    .updateTable("booking_quotations")
    .set({ status: "sent", sent_at: new Date() })
    .where("id", "=", header.id)
    .execute();

  await db
    .updateTable("services")
    .set({ name: "New music", base_price_minor: "750000" })
    .where("id", "=", service.id)
    .execute();

  const { getBookingDetailsService, getLatestQuotationService } =
    await import("../../src/services/ai/get-my-booking-facts.js");
  const result = await getBookingDetailsService({
    db,
    customerId,
    conversationId,
  });
  assert.equal(result.status, "found");
  assert.equal(result.latestChange, null);
  assert.deepEqual(
    result.bookingRequest.eventDays.map(({ date, services }) => ({
      date,
      services,
    })),
    [
      {
        date: "2099-01-01",
        services: [
          { name: "New music", requestedHours: 6, requestedPax: null },
        ],
      },
      {
        date: "2099-01-02",
        services: [
          { name: "New music", requestedHours: 3, requestedPax: null },
        ],
      },
    ],
  );
  assert.doesNotMatch(
    JSON.stringify(result),
    /PRIVATE_DAY_NOTE|PRIVATE_SERVICE_NOTE|contactName|phoneNumber|customerId|bookingRequestId/,
  );

  const offers = await getLatestQuotationService({
    db,
    customerId,
    conversationId,
  });
  assert.equal(offers.status, "found");
  assert.equal(offers.quotation.totalAmountPesos, 11000);
  assert.deepEqual(
    offers.quotation.days.map(({ date, subtotalPesos, items }) => [
      date,
      offers.quotation.version,
      subtotalPesos,
      items[0]?.name,
    ]),
    [
      ["2099-01-01", 1, 6000, "Original music"],
      ["2099-01-02", 1, 5000, "Original music"],
    ],
  );
  const unlinked = await conversation(customerId);
  assert.deepEqual(
    await getBookingDetailsService({
      db,
      customerId,
      conversationId: unlinked,
    }),
    { status: "no_linked_request" },
  );
  await assert.rejects(
    getBookingDetailsService({ db, customerId: otherId, conversationId }),
  );
  await assert.rejects(
    getLatestQuotationService({ db, customerId: otherId, conversationId }),
  );
});
