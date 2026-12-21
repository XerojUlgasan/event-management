import { isDeepStrictEqual } from "node:util";
import {
  inquiryCheckSchema,
  inquiryConsultationSchema,
  type InquiryCheck,
  type InquiryConsultation,
} from "@event-management/contracts/inquiry-workflow";
import {
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import { type Kysely, type Transaction } from "kysely";
import type { DB, JsonObject, QuotationChangeType } from "../../db/types.js";

type Target = { organizerId: string; bookingId: string };

// The caller locks the booking and then its event day before changing either.
export async function recordDayQuotationReviews(
  trx: Transaction<DB>,
  input: {
    bookingId: string;
    eventDayId: string;
    actorId: string;
    changes: Array<{
      type: QuotationChangeType;
      previous: JsonObject;
      current: JsonObject;
    }>;
  },
) {
  const changes = input.changes.filter(
    ({ previous, current }) => !isDeepStrictEqual(previous, current),
  );

  if (!changes.length) return;

  const quote = await trx
    .selectFrom("event_days_quotations as quote")
    .innerJoin(
      "booking_quotations as header",
      "header.id",
      "quote.booking_quotation_id",
    )
    .innerJoin("event_days as day", "day.id", "quote.event_day_id")
    .select("quote.id")
    .where("day.booking_request_id", "=", input.bookingId)
    .where("day.id", "=", input.eventDayId)
    .where("header.status", "=", "sent")
    .executeTakeFirst();

  if (!quote) return;

  await trx
    .insertInto("event_days_quotation_reviews")
    .values(
      changes.map(({ type, previous, current }) => ({
        quotation_id: quote.id,
        change_type: type,
        previous_snapshot: JSON.stringify(previous),
        current_snapshot: JSON.stringify(current),
        changed_by: input.actorId,
        reviewed_by: null,
        reviewed_at: null,
      })),
    )
    .execute();
}

export async function listInquiryChecks(db: Kysely<DB>, target: Target) {
  const rows = await db
    .selectFrom("inquiry_feasibility_checks")
    .select([
      "check_type",
      "event_day_id",
      "status",
      "note",
      "checked_by",
      "checked_at",
      "scope_snapshot",
      "is_stale",
    ])
    .where("organizer_id", "=", target.organizerId)
    .where("booking_request_id", "=", target.bookingId)
    .execute();

  return rows.map((row) =>
    inquiryCheckSchema.parse({
      group: row.check_type,
      eventDayId: row.event_day_id,
      status: row.status,
      note: row.note,
      checkedBy: row.checked_by,
      checkedAt: row.checked_at?.toISOString() ?? null,
      scope: row.scope_snapshot,
      stale: row.is_stale,
    }),
  );
}

export async function recordInquiryCheck(
  trx: Transaction<DB>,
  target: Target,
  check: InquiryCheck,
  actorId: string,
) {
  const values = {
    status: check.status,
    note: check.note,
    checked_by: check.checkedAt ? actorId : null,
    checked_at: check.checkedAt,
    scope_snapshot: JSON.stringify(check.scope),
    is_stale: false,
  };

  await trx
    .insertInto("inquiry_feasibility_checks")
    .values({
      booking_request_id: target.bookingId,
      organizer_id: target.organizerId,
      check_type: check.group,
      event_day_id: check.eventDayId,
      ...values,
    })
    .onConflict((oc) =>
      oc.columns(["event_day_id", "check_type"]).doUpdateSet(values),
    )
    .execute();
}

export async function markStaleInquiryChecks(
  trx: Transaction<DB>,
  target: Target,
  checks: InquiryCheck[],
) {
  const stale = checks.filter((check) => check.stale);

  if (!stale.length) return;

  await trx
    .updateTable("inquiry_feasibility_checks")
    .set({ is_stale: true })
    .where("organizer_id", "=", target.organizerId)
    .where("booking_request_id", "=", target.bookingId)
    .where((eb) =>
      eb.or(
        stale.map(({ eventDayId, group }) =>
          eb.and([
            eb("event_day_id", "=", eventDayId),
            eb("check_type", "=", group),
          ]),
        ),
      ),
    )
    .where("is_stale", "=", false)
    .execute();
}

export async function listInquiryConsultations(db: Kysely<DB>, target: Target) {
  const rows = await db
    .selectFrom("inquiry_consultations")
    .select([
      "id",
      "type",
      "scheduled_at",
      "time_zone",
      "location",
      "status",
      "decisions",
    ])
    .where("organizer_id", "=", target.organizerId)
    .where("booking_request_id", "=", target.bookingId)
    .orderBy("scheduled_at")
    .orderBy("id")
    .execute();

  return rows.map((row) => {
    const parts = zonedPartValues(
      zonedFormat(row.time_zone, "minute"),
      row.scheduled_at,
    );

    return inquiryConsultationSchema.parse({
      id: row.id,
      kind: row.type,
      date: `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}`,
      time: `${parts.hour}:${parts.minute}`,
      timeZone: row.time_zone,
      location: row.location,
      status: row.status,
      decisions: row.decisions,
    });
  });
}

export type ConsultationChange =
  | {
      kind: "add" | "move";
      appointment: InquiryConsultation;
      scheduledAt: Date;
    }
  | { kind: "finish"; appointment: InquiryConsultation };

export async function writeInquiryConsultation(
  trx: Transaction<DB>,
  target: Target,
  actorId: string,
  change: ConsultationChange,
  now: Date,
) {
  const { appointment } = change;
  const values = {
    type: appointment.kind,
    time_zone: appointment.timeZone,
    location: appointment.location,
  };

  if (change.kind === "add") {
    await trx
      .insertInto("inquiry_consultations")
      .values({
        id: appointment.id,
        organizer_id: target.organizerId,
        booking_request_id: target.bookingId,
        created_by: actorId,
        status: "scheduled",
        created_at: now,
        updated_at: now,
        scheduled_at: change.scheduledAt,
        ...values,
      })
      .execute();

    return;
  }

  await trx
    .updateTable("inquiry_consultations")
    .set({
      ...(change.kind === "move"
        ? { ...values, scheduled_at: change.scheduledAt }
        : { status: appointment.status, decisions: appointment.decisions }),
      updated_at: now,
    })
    .where("organizer_id", "=", target.organizerId)
    .where("booking_request_id", "=", target.bookingId)
    .where("id", "=", appointment.id)
    .where("status", "=", "scheduled")
    .returning("id")
    .executeTakeFirstOrThrow();
}
