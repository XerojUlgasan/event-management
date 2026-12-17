import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

// A workflow is optional and has at most one row per booking.
export function selectInquiryWorkflow(db: Kysely<DB>, bookingId: string) {
  return db
    .selectFrom("booking_requests as booking")
    .leftJoin(
      "inquiry_workflows as workflow",
      "workflow.booking_request_id",
      "booking.id",
    )
    .where("booking.id", "=", bookingId);
}
