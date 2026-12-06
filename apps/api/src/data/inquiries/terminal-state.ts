import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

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

// For a write, first lock the booking, then read its workflow in a new statement.
// A competing confirmation may create the workflow row while the booking lock waits.
export async function getInquiryTerminalState(
  db: Kysely<DB>,
  booking: { id: string; status: string },
) {
  const workflow = await db
    .selectFrom("inquiry_workflows")
    .select(["confirmed_at", "closed_at"])
    .where("booking_request_id", "=", booking.id)
    .executeTakeFirst();

  return workflowTerminalState(booking.status, workflow);
}
