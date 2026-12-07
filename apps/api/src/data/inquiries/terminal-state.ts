import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { selectInquiryWorkflow } from "./select-inquiry-workflow.js";

export function workflowTerminalState(
  status: string,
  workflow?: { confirmed_at: Date | null; closed_at: Date | null },
) {
  return inquiryTerminalState({
    status,
    salesMilestone: workflow?.confirmed_at
      ? "booking_confirmed"
      : workflow?.closed_at
        ? "inquiry_closed"
        : null,
  });
}

// For a write, first lock the booking, then read its workflow and brief in a new statement.
export async function getInquiryTerminalState(
  db: Kysely<DB>,
  booking: { id: string; status: string },
) {
  const workflow = await selectInquiryWorkflow(db, booking.id)
    .select(["brief.confirmed_at", "workflow.closed_at"])
    .executeTakeFirst();

  return workflowTerminalState(booking.status, workflow);
}
