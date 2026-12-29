import { sql, type Kysely, type NotNull } from "kysely";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  overviewTimeZone,
  type OrganizerWeek,
  type OverviewAttention,
} from "@event-management/contracts/organizer-overview";
import { selectPreparationTasks } from "../../data/booking-requests/event-preparation.js";
import { conversationInboxRows } from "../../data/inquiries/conversation-inbox.js";
import { messagePreview } from "../../data/inquiries/attention.js";
import type { DB } from "../../db/types.js";
import { listOrganizerScheduleService } from "../booking-requests/list-organizer-operations.js";

export async function getOrganizerWeek(
  db: Kysely<DB>,
  organizerId: string,
  now = new Date(),
): Promise<OrganizerWeek> {
  const today = calendarDateInTimeZone(now, overviewTimeZone);
  const month = today.slice(0, 7) + "-01";
  const start = sql`${month}::date`;
  const end = sql`(${start} + interval '1 month')`;

  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const eventDays = await listOrganizerScheduleService(
        trx,
        organizerId,
        today,
        "week",
      );

      const next = eventDays.find(
        (day) => Date.parse(day.endsAt) > now.getTime(),
      );

      const checklist = next?.canPrepare
        ? await selectPreparationTasks(trx, next.inquiryId)
            .select([
              sql<number>`count(*)::int`.as("total"),
              sql<number>`count(completed_at)::int`.as("done"),
            ])
            .executeTakeFirstOrThrow()
        : null;

      // Count submissions by Manila instant and calendar days by their stored civil date.
      const submitted = trx
        .selectFrom("booking_requests as b")
        .where("b.organizer_id", "=", organizerId)
        .where("b.submitted_at", "is not", null);

      const totals = await trx
        .selectNoFrom((eb) => [
          eb.exists(submitted.select("b.id")).as("hasBookings"),
          submitted
            .where(
              "b.submitted_at",
              ">=",
              sql<Date>`${start}::timestamp at time zone ${overviewTimeZone}`,
            )
            .where(
              "b.submitted_at",
              "<",
              sql<Date>`${end} at time zone ${overviewTimeZone}`,
            )
            .select(sql<number>`count(*)::int`.as("n"))
            .as("requests"),
          submitted
            .innerJoin("event_days as d", "d.booking_request_id", "b.id")
            .where("d.status", "=", "scheduled")
            .where("d.event_date", ">=", sql<Date>`${start}`)
            .where("d.event_date", "<", sql<Date>`${end}`)
            .select(sql<number>`count(*)::int`.as("n"))
            .as("scheduled"),
        ])
        .executeTakeFirstOrThrow();

      return {
        today,
        eventDays,
        nextDayId: next?.id ?? null,
        checklist,
        hasBookings: Boolean(totals.hasBookings),
        month: {
          requests: totals.requests ?? 0,
          scheduled: totals.scheduled ?? 0,
        },
      };
    });
}

export async function getOverviewAttention(
  db: Kysely<DB>,
  organizerId: string,
): Promise<OverviewAttention> {
  // Only organizer managers can access this route. Reuse the inbox predicates
  // before limiting: new is a subset of needs_reply and due can overlap both.
  const rows = await conversationInboxRows(db, {
    organizerId,
    storefrontOnly: false,
  })
    .where("inquiry_id", "is not", null)
    .where((eb) =>
      eb.or([eb("needs_reply", "=", true), eb("follow_up_due", "=", true)]),
    )
    .select([
      "inquiry_id as inquiryId",
      "customer_name as customer",
      "event_type as eventType",
      "next_action as nextAction",
      "new as isNew",
      "follow_up_due as due",
      sql<number>`(count(*) over ())::int`.as("total"),
      sql<string | null>`(select ${messagePreview} from messages m
        where m.id = inbox.last_customer_message_id and m.conversation_id = inbox.conversation_id)`.as(
        "preview",
      ),
    ])
    .$narrowType<{ inquiryId: NotNull }>()
    .orderBy("activity_at", "desc")
    .orderBy("row_key", "desc")
    .limit(4)
    .execute();

  return {
    total: rows[0]?.total ?? 0,
    items: rows.map((row) => ({
      inquiryId: row.inquiryId,
      customer: row.customer,
      eventType: row.eventType,
      kind: row.due ? "follow-up" : row.isNew ? "new" : "reply",
      detail: row.due ? row.nextAction : row.isNew ? null : row.preview,
    })),
  };
}
