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
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Target = { organizerId: string; bookingId: string };

export async function listInquiryChecks(db: Kysely<DB>, target: Target) {
  const rows = await db
    .selectFrom("inquiry_feasibility_checks")
    .select([
      "check_type",
      "status",
      "note",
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
      status: row.status,
      note: row.note,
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
      ...values,
    })
    .onConflict((oc) =>
      oc.columns(["booking_request_id", "check_type"]).doUpdateSet(values),
    )
    .execute();
}

export async function markStaleInquiryChecks(
  trx: Transaction<DB>,
  target: Target,
  checks: InquiryCheck[],
) {
  const groups = checks
    .filter((check) => check.stale)
    .map((check) => check.group);

  if (!groups.length) return;

  await trx
    .updateTable("inquiry_feasibility_checks")
    .set({ is_stale: true })
    .where("organizer_id", "=", target.organizerId)
    .where("booking_request_id", "=", target.bookingId)
    .where("check_type", "in", groups)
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
