import assert from "node:assert/strict";
import { sql } from "kysely";
import type { Pool } from "pg";
import { createTestSession } from "./api-test-context.js";

export function createOrganizerOperationsHelpers(
  getContext: () => {
    db: typeof import("../../src/db/client.js").db;
    pool: Pool;
    app: typeof import("../../src/app.js").app;
  },
) {
  function account(
    role: "admin" | "customer" | "super_admin",
    organizerId?: string,
  ) {
    return createTestSession(getContext().db, role, organizerId);
  }

  async function call(
    path: string,
    status: number,
    viewer?: { cookie: string; organizerSlug?: string },
    body?: unknown,
    slug?: string,
    runtime = getContext().app,
  ) {
    const result = await runtime.request(`/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(viewer ? { Cookie: viewer.cookie } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(slug || !viewer?.organizerSlug
          ? {}
          : { "X-Organizer-Slug": viewer.organizerSlug }),
        ...(slug ? { "X-Organizer-Slug": slug } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.equal(result.status, status, await result.clone().text());

    return result.json();
  }

  async function historicalDraft(
    eventDayId: string,
    actorId: string,
    version: number,
    createdAt: Date,
    pkg: { id: string; name: string; amount: number },
    previous?: { id: string; reason: string },
    discount?: { name: string; amount: number },
  ) {
    const { db, pool } = getContext();
    const day = (
      await pool.query<{ booking_request_id: string; event_date: string }>(
        "select booking_request_id, event_date::text from event_days where id=$1",
        [eventDayId],
      )
    ).rows[0]!;
    const header = await db
      .insertInto("booking_quotations")
      .values({
        booking_request_id: day.booking_request_id,
        created_by: actorId,
        version,
        created_at: createdAt,
        previous_quotation_id: previous?.id ?? null,
        expiry_days: null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const quote = await db
      .insertInto("event_days_quotations")
      .values({
        event_day_id: eventDayId,
        booking_quotation_id: header.id,
        day_snapshot: JSON.stringify({
          eventDate: day.event_date,
          guestCount: null,
          startsAt: null,
          endsAt: null,
          setup: null,
        }),
        created_at: createdAt,
        reviewed_at: createdAt,
        revision_reason: previous?.reason ?? null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const lines = await db
      .insertInto("event_days_quotations_items")
      .values([
        {
          quotation_id: quote.id,
          part: "base",
          item_type: "package",
          package_id: pkg.id,
          package_version_id: (
            await db
              .selectFrom("packages")
              .select("current_version_id")
              .where("id", "=", pkg.id)
              .executeTakeFirstOrThrow()
          ).current_version_id,
          name: pkg.name,
          fixed_price_minor: pkg.amount,
          unit_price_minor: pkg.amount,
          sort_order: 0,
        },
        ...(discount
          ? [
              {
                quotation_id: quote.id,
                item_type: "discount" as const,
                name: discount.name,
                fixed_price_minor: discount.amount,
                unit_price_minor: discount.amount,
                sort_order: 1,
              },
            ]
          : []),
      ])
      .returning("id")
      .execute();

    return {
      id: header.id,
      dayId: quote.id,
      lineIds: lines.map(({ id }) => id),
    };
  }

  async function deliverHistoricalQuote(
    id: string,
    sentAt: Date,
    previousId?: string,
  ) {
    const { db } = getContext();
    await db.transaction().execute(async (trx) => {
      if (previousId)
        await trx
          .updateTable("booking_quotations")
          .set({ status: "superseded", superseded_at: sentAt })
          .where("id", "=", previousId)
          .execute();

      await sql`update event_days d set decision_at=${sentAt},
      decision_by=q.created_by, decision_snapshot=public.event_day_decision_scope(d.id)
      from booking_quotations q join event_days_quotations s on s.booking_quotation_id=q.id
      where q.id=${id}::uuid and d.id=s.event_day_id and d.status='requested'`.execute(
        trx,
      );
      await trx
        .updateTable("booking_quotations")
        .set({ status: "sent", sent_at: sentAt })
        .where("id", "=", id)
        .execute();
    });
  }

  return { account, call, historicalDraft, deliverHistoricalQuote };
}
