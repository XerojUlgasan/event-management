import {
  inquiryTerminalState,
  type EventDayStatus,
} from "@event-management/contracts/booking-requests";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { selectInquiryWorkflow } from "./select-inquiry-workflow.js";

export function workflowTerminalState(
  status: string,
  workflow?: { closed_at: Date | null } | null,
  eventDays?: readonly { status: EventDayStatus }[],
) {
  return inquiryTerminalState({
    status,
    salesMilestone: workflow?.closed_at ? "inquiry_closed" : null,
    eventDays,
  });
}

// For a write, first lock the booking, then read its workflow and days.
export async function getInquiryTerminalState(
  db: Kysely<DB>,
  booking: { id: string; status: string },
) {
  const [workflow, days] = await Promise.all([
    selectInquiryWorkflow(db, booking.id)
      .select("workflow.closed_at")
      .executeTakeFirst(),
    db
      .selectFrom("event_days")
      .select("status")
      .where("booking_request_id", "=", booking.id)
      .execute(),
  ]);

  return workflowTerminalState(booking.status, workflow, days);
}
