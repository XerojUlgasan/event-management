import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import {
  inquiryPlanningScope,
  noInquiryPlanning,
  type EventDayDecision,
} from "@event-management/contracts/inquiry-workflow";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { requestedDayReadinessError } from "./requested-day-times.js";

export async function listDayDecisions(
  db: Kysely<DB>,
  bookingId: string,
  timeZone: string,
  days: BookingEventDay[],
): Promise<EventDayDecision[]> {
  const requested = days.filter(({ status }) => status === "requested");

  if (!requested.length) return [];

  const rows = await db
    .selectFrom("event_days as d")
    .select([
      "d.id",
      "d.decision_at",
      "d.decision_by",
      sql<boolean>`d.decision_snapshot = public.event_day_decision_scope(d.id)`.as(
        "matches",
      ),
      sql<boolean>`exists (
        select from event_days_venue sel join venues v on v.id = sel.venue_id
        where sel.event_day_id = d.id and v.archived_at is not null
      ) or exists (
        select from event_days_package sel join packages p on p.id = sel.package_id
        where sel.event_day_id = d.id and p.archived_at is not null
      ) or exists (
        select from event_days_services sel join services s on s.id = sel.service_id
        where sel.event_day_id = d.id and s.archived_at is not null
      )`.as("has_archived_selection"),
    ])
    .where("d.booking_request_id", "=", bookingId)
    .where("d.status", "=", "requested")
    .execute();

  const decisions = new Map(rows.map((row) => [row.id, row]));

  return requested.map((day) => {
    const decision = decisions.get(day.id);
    const blockedReason = !inquiryPlanningScope(day).available
      ? noInquiryPlanning
      : (requestedDayReadinessError(day, timeZone) ??
        (decision?.has_archived_selection
          ? "A selected catalog item is unavailable."
          : null));

    return {
      eventDayId: day.id,
      confirmedAt: decision?.matches
        ? (decision.decision_at?.toISOString() ?? null)
        : null,
      confirmedBy: decision?.matches ? decision.decision_by : null,
      blockedReason,
    };
  });
}
