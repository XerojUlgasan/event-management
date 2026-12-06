import {
  inquiryAgreedScopeSchema,
  type InquiryAgreedScope,
} from "@event-management/contracts/inquiry-workflow";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";

// The caller must authorize the booking before reading its organizer's scope.
export async function getInquiryAgreedScope(
  db: Kysely<DB>,
  bookingId: string,
): Promise<InquiryAgreedScope | null> {
  const row = await db
    .selectFrom("inquiry_workflows")
    .select(sql<unknown>`details -> 'agreedScope'`.as("agreed_scope"))
    .where("booking_request_id", "=", bookingId)
    .executeTakeFirst();

  return row?.agreed_scope == null
    ? null
    : inquiryAgreedScopeSchema.parse(row.agreed_scope);
}
