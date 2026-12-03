import { sql } from "kysely";
import { ORGANIZER_INQUIRY_REFERENCE_PREFIX } from "../../constants/organizers.js";

export const legacyOrganizerId = sql<string>`nullif(current_setting('clemora.organizer_id', true), '')::uuid`;

const organizerInquiryReferencePattern =
  ORGANIZER_INQUIRY_REFERENCE_PREFIX + "%";

export function legacyBookingScope(alias = "booking_requests") {
  return sql<boolean>`${sql.ref(alias + ".organizer_id")} = ${legacyOrganizerId}
    and ${sql.ref(alias + ".reference")} not like ${organizerInquiryReferencePattern}`;
}

export function legacyConversationScope(alias = "c") {
  return sql<boolean>`${sql.ref(alias + ".organizer_id")} = ${legacyOrganizerId}
    and not exists (
      select 1 from booking_requests organizer_inquiry
      where organizer_inquiry.id = ${sql.ref(alias + ".booking_request_id")}
      and organizer_inquiry.reference like ${organizerInquiryReferencePattern}
    )`;
}
