import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

// Both joins are one-to-one with the booking. A brief can exist without a workflow.
export function selectInquiryWorkflow(db: Kysely<DB>, bookingId: string) {
  return db
    .selectFrom("booking_requests as booking")
    .leftJoin(
      "inquiry_workflows as workflow",
      "workflow.booking_request_id",
      "booking.id",
    )
    .leftJoin(
      "inquiry_event_briefs as brief",
      "brief.booking_request_id",
      "booking.id",
    )
    .where("booking.id", "=", bookingId);
}
