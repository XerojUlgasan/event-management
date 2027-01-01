import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type { Pool } from "pg";
import type { DB } from "../../src/db/types.js";
import { hashSessionToken } from "../../src/utils/session.js";
import { activateOrganizerSubscription } from "./activate-organizer-subscription.js";
import { recordSubmissionAudit } from "./submitted-inquiry.js";
import {
  insertDayPackageFixture,
  insertDayServiceFixture,
  insertDayVenueFixture,
  insertPackageFixture,
  insertQuoteItemFixture,
  insertServiceFixture,
  insertVenueFixture,
} from "./catalog-versions.js";

/** Use only with a freshly migrated disposable test database owned by the caller. */
export async function createIssue261Fixtures(db: Kysely<DB>, pool: Pool) {
  async function account(role: "admin" | "customer") {
    const token = randomUUID();
    const user = await db
      .insertInto("users")
      .values({
        email: `${randomUUID()}@example.test`,
        password_hash: "unused",
        role,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("sessions")
      .values({
        user_id: user.id,
        token_hash: hashSessionToken(token),
        expires_at: new Date(Date.now() + 3_600_000),
      })
      .execute();

    return { id: user.id, cookie: `em_session=${token}` };
  }

  async function business(name: string) {
    const slug = randomUUID();
    const organizer = await db
      .insertInto("organizers")
      .values({ slug, name })
      .returning("id")
      .executeTakeFirstOrThrow();
    await activateOrganizerSubscription(pool, organizer.id);

    return { ...organizer, slug };
  }

  const organizer = await business("Fixture organizer");
  const otherBusiness = await business("Other fixture organizer");
  const customer = await account("customer");
  const otherCustomer = await account("customer");
  const manager = await account("admin");
  const readOnlyMember = await account("customer");
  const otherManager = await account("admin");
  await db
    .insertInto("organizer_memberships")
    .values([
      { organizer_id: organizer.id, user_id: manager.id, role: "admin" },
      {
        organizer_id: organizer.id,
        user_id: readOnlyMember.id,
        role: "customer",
      },
      {
        organizer_id: otherBusiness.id,
        user_id: otherManager.id,
        role: "admin",
      },
    ])
    .execute();

  const includedVenue = await insertVenueFixture(db, {
    organizer_id: organizer.id,
    slug: randomUUID(),
    name: "Included hall",
    included_minutes: 240,
    published_at: new Date(),
  });
  const separateVenue = await insertVenueFixture(db, {
    organizer_id: organizer.id,
    slug: randomUUID(),
    name: "Separate hall",
    included_minutes: 240,
    fixed_price_pesos: 1000,
    overtime_rate_minor: 50000,
    published_at: new Date(),
  });
  const pkg = await insertPackageFixture(db, {
    organizer_id: organizer.id,
    slug: randomUUID(),
    name: "Reception package",
    venue_id: includedVenue.id,
    price: 2000,
    max_guests: 60,
    published_at: new Date(),
  });
  const services = [];

  for (const name of ["Catering", "Sound", "Lighting"]) {
    services.push(
      await insertServiceFixture(db, {
        organizer_id: organizer.id,
        slug: randomUUID(),
        name,
        description: name,
        pricing_mode: "base_excess",
        base_price_minor: 50000,
        included_minutes: 240,
        extra_hour_rate_minor: 10000,
        published_at: new Date(),
      }),
    );
  }

  const [catering, sound, lighting] = services;

  if (!catering || !sound || !lighting)
    throw new Error("Missing fixture services");

  /** A new booking for each test. The caller owns teardown of the database. */
  async function booking(
    status: "requested" | "scheduled" = "requested",
    arrangements: "catalog" | "private-help" = "catalog",
  ) {
    const row = await db
      .insertInto("booking_requests")
      .values({
        organizer_id: organizer.id,
        customer_id: customer.id,
        contact_name: "Fixture customer",
        phone_number: "09170000000",
        event_type: "Wedding",
        time_zone: "Asia/Manila",
        submitted_at: new Date(),
        status: status === "scheduled" ? "accepted" : "under_review",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await recordSubmissionAudit(pool, row.id);
    const days = await db
      .insertInto("event_days")
      .values([
        {
          booking_request_id: row.id,
          status,
          event_date: "2099-01-03",
          starts_at: "2099-01-03T08:00:00Z",
          ends_at: "2099-01-03T12:00:00Z",
          guest_count: 40,
          venue_kind: arrangements === "catalog" ? "included" : null,
        },
        {
          booking_request_id: row.id,
          status,
          event_date: "2099-01-04",
          starts_at: "2099-01-04T08:00:00Z",
          ends_at: "2099-01-04T14:00:00Z",
          guest_count: 40,
          venue_kind: arrangements === "catalog" ? "separate" : null,
        },
      ])
      .returning(["id", "event_date"])
      .execute();
    const first = days[0];
    const second = days[1];

    if (!first || !second) throw new Error("Missing fixture days");

    for (const day of [first, second]) {
      await insertDayPackageFixture(db, {
        event_day_id: day.id,
        package_id: pkg.id,
        added_by: "customer",
      });

      for (const service of [catering, sound]) {
        await insertDayServiceFixture(db, {
          event_day_id: day.id,
          service_id: service.id,
          requested_hours: 3,
          requested_pax: 12,
          added_by: "customer",
        });
      }
    }

    if (arrangements === "catalog") {
      await insertDayVenueFixture(db, {
        event_day_id: first.id,
        venue_id: includedVenue.id,
        added_by: "customer",
        excess_minutes: 0,
      });
      await insertDayVenueFixture(db, {
        event_day_id: second.id,
        venue_id: separateVenue.id,
        added_by: "customer",
        excess_minutes: 120,
      });
    } else {
      // T1 adds these columns; the G1 checkout regenerates DB types.
      await pool.query(
        `update event_days set venue_kind = 'customer_provided',
         customer_venue_name = $2, customer_venue_address = $3,
         customer_venue_instructions = $4 where id = $1`,
        [
          first.id,
          privateVenue.name,
          privateVenue.address,
          privateVenue.instructions,
        ],
      );
      await pool.query(
        "update event_days set venue_kind = 'help_requested' where id = $1",
        [second.id],
      );
    }

    const lines = await db
      .selectFrom("event_days_services")
      .select(["id", "event_day_id", "service_id"])
      .where("event_day_id", "in", [first.id, second.id])
      .execute();

    return { id: row.id, first, second, lines, arrangements };
  }

  const privateVenue = {
    name: "Fixture hotel",
    address: "1 Example Road",
    instructions: null,
  };

  /** A persisted partial draft; private venue details stay incomplete in the client draft. */
  async function partialDraft() {
    const draft = await db
      .insertInto("booking_requests")
      .values({
        organizer_id: organizer.id,
        customer_id: customer.id,
        contact_name: "Fixture customer",
        submitted_at: null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const day = await db
      .insertInto("event_days")
      .values({
        booking_request_id: draft.id,
        event_date: "2099-01-03",
        status: "requested",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await insertDayServiceFixture(db, {
      event_day_id: day.id,
      service_id: catering.id,
      added_by: "customer",
    });

    return {
      id: draft.id,
      day,
      partialChoice: {
        venueKind: "customer_provided" as const,
        venueId: null,
        customerVenue: { name: "Fixture hotel", address: "" },
      },
    };
  }

  /** Inserts a reviewed, sent and accepted quotation using the database's normal history guards. */
  async function acceptedQuote(plan: Awaited<ReturnType<typeof booking>>) {
    const { dailyBasis } =
      await import("../../src/services/quotations/daily-quotation.js");

    const bases = await Promise.all(
      [plan.first, plan.second].map((day) => dailyBasis(db, plan.id, day.id)),
    );

    if (!bases[0] || !bases[1]) throw new Error("Missing quotation basis");

    const quote = await db
      .insertInto("booking_quotations")
      .values({
        booking_request_id: plan.id,
        version: 1,
        created_by: manager.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    for (const [index, day] of [plan.first, plan.second].entries()) {
      const basis = bases[index]!;
      await pool.query(
        `update event_days set decision_at = now(), decision_by = $2,
        decision_snapshot = public.event_day_decision_scope(id) where id = $1`,
        [day.id, manager.id],
      );
      const section = await db
        .insertInto("event_days_quotations")
        .values({
          booking_quotation_id: quote.id,
          event_day_id: day.id,
          reviewed_at: new Date(),
          day_snapshot: JSON.stringify({
            eventDate: index === 0 ? "2099-01-03" : "2099-01-04",
            guestCount: 40,
            startsAt:
              index === 0
                ? "2099-01-03T08:00:00.000Z"
                : "2099-01-04T08:00:00.000Z",
            endsAt:
              index === 0
                ? "2099-01-03T12:00:00.000Z"
                : "2099-01-04T14:00:00.000Z",
            setup: null,
            linePricingVersion: 1,
            scopeRevision: basis.scopeRevision,
            pricingRevision: basis.pricingRevision,
            extraChoices: basis.extraChoices,
            venueKind:
              plan.arrangements === "catalog"
                ? index === 0
                  ? "included"
                  : "separate"
                : index === 0
                  ? "customer_provided"
                  : "help_requested",
            ...(plan.arrangements === "private-help" && index === 0
              ? {
                  customerVenue: {
                    name: privateVenue.name,
                    address: privateVenue.address,
                  },
                }
              : {}),
          }),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await insertQuoteItemFixture(db, {
        quotation_id: section.id,
        item_type: "package",
        package_id: pkg.id,
        name: pkg.name,
        part: "base",
        fixed_price_minor: 200000,
        unit_price_minor: 200000,
        sort_order: 0,
      });

      for (const [position, service] of [catering, sound].entries()) {
        await insertQuoteItemFixture(db, {
          quotation_id: section.id,
          item_type: "service",
          service_id: service.id,
          name: service.name,
          part: "base",
          fixed_price_minor: 50000,
          unit_price_minor: 50000,
          sort_order: position + 1,
        });
      }

      if (plan.arrangements === "catalog" && index === 1) {
        await insertQuoteItemFixture(db, {
          quotation_id: section.id,
          item_type: "venue",
          venue_id: separateVenue.id,
          name: separateVenue.name,
          part: "base",
          fixed_price_minor: 100000,
          unit_price_minor: 100000,
          sort_order: 3,
        });
        await insertQuoteItemFixture(db, {
          quotation_id: section.id,
          item_type: "venue",
          venue_id: separateVenue.id,
          name: separateVenue.name,
          part: "overtime",
          fixed_price_minor: 100000,
          unit_price_minor: 50000,
          quantity: 2,
          sort_order: 4,
        });
      }
    }

    await db
      .updateTable("booking_quotations")
      .set({ status: "sent", sent_at: new Date() })
      .where("id", "=", quote.id)
      .execute();
    await db
      .updateTable("booking_quotations")
      .set({
        customer_response: "accepted",
        responded_at: new Date(),
        responded_by: customer.id,
      })
      .where("id", "=", quote.id)
      .execute();

    return quote;
  }

  return {
    organizer,
    otherBusiness,
    customer,
    otherCustomer,
    manager,
    readOnlyMember,
    otherManager,
    includedVenue,
    separateVenue,
    package: pkg,
    services: { catering, sound, lighting },
    booking,
    partialDraft,
    acceptedQuote,
    choices: {
      included: { venueKind: "included" as const, venueId: includedVenue.id },
      separate: { venueKind: "separate" as const, venueId: separateVenue.id },
      customerProvided: {
        venueKind: "customer_provided" as const,
        venueId: null,
        customerVenue: privateVenue,
      },
      helpRequested: { venueKind: "help_requested" as const, venueId: null },
    },
  };
}
