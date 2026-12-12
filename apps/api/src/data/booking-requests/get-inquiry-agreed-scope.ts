import {
  inquiryAgreedScopeSchema,
  type InquiryAgreedScope,
} from "@event-management/contracts/inquiry-workflow";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

// The caller must authorize the booking before reading its organizer's scope.
export async function getInquiryAgreedScope(
  db: Kysely<DB>,
  bookingId: string,
): Promise<InquiryAgreedScope> {
  const row = await db
    .selectFrom("booking_requests")
    .select("agreed_details")
    .where("id", "=", bookingId)
    .executeTakeFirstOrThrow();

  return inquiryAgreedScopeSchema.parse(row.agreed_details);
}
