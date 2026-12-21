import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../src/db/types.js";
import { testOrganizerId } from "../helpers/test-organizer.js";

export async function draftService(
  db: Kysely<DB>,
  name: string,
  organizerId: string = testOrganizerId,
) {
  const { id } = await db
    .insertInto("services")
    .values({
      organizer_id: organizerId,
      slug: randomUUID(),
      name,
      description: name,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  return id;
}

export async function eventDayForChat(db: Kysely<DB>, conversationId: string) {
  const day = await db
    .selectFrom("conversations as c")
    .innerJoin(
      "event_days as d",
      "d.booking_request_id",
      "c.booking_request_id",
    )
    .select("d.id")
    .where("c.id", "=", conversationId)
    .orderBy("d.event_date")
    .executeTakeFirstOrThrow();

  return day.id;
}

export function bookingDay(db: Kysely<DB>, bookingId: string) {
  return db
    .selectFrom("event_days as d")
    .leftJoin("event_days_package as p", "p.event_day_id", "d.id")
    .select([
      "d.id",
      "d.guest_count",
      "d.notes",
      "p.package_id",
      sql<string>`d.event_date::text`.as("date"),
    ])
    .where("d.booking_request_id", "=", bookingId)
    .orderBy("d.event_date")
    .executeTakeFirstOrThrow();
}

export function bookingServices(db: Kysely<DB>, bookingId: string) {
  return db
    .selectFrom("event_days as d")
    .innerJoin("event_days_services as s", "s.event_day_id", "d.id")
    .innerJoin("services as c", "c.id", "s.service_id")
    .select(["s.id", "c.name as service_name", "s.requested_hours"])
    .where("d.booking_request_id", "=", bookingId)
    .orderBy("d.event_date")
    .orderBy("c.name")
    .execute();
}
