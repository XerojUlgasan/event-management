import { sql, type Kysely, type Transaction } from "kysely";
import {
  assistantDraftDetailsSchema,
  bookingDraftFieldsSchema,
} from "@event-management/contracts/booking-draft";
import { MAX_SPECIAL_REQUESTS_LENGTH } from "@event-management/contracts/limits/booking-requests";
import { requestedDaysSchema } from "../../controllers/booking-requests/schemas.js";
import type { DB } from "../../db/types.js";
import { utcTimestampSql } from "../../utils/sql-page.js";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import {
  readConversationMemoryData,
  type ConversationMemoryScope,
} from "./conversation-memory.js";
import { assertImageMessageJobLeaseData } from "./message-processing.js";

export type BookingDraftScope = ConversationMemoryScope & {
  expectedRevision: string | null;
};

export async function guardBookingDraftData(
  db: Transaction<DB>,
  scope: BookingDraftScope,
  abortSignal?: AbortSignal,
) {
  abortSignal?.throwIfAborted();
  const conversation = await db
    .selectFrom("conversations")
    .select([
      "id",
      "customer_id",
      "booking_request_id",
      "guest_identity_id",
      "organizer_id",
    ])
    .select(
      organizerAssistantPredicate("ai_handoff").as("is_organizer_assistant"),
    )
    .where("id", "=", scope.conversationId)
    .forUpdate()
    .executeTakeFirst();

  if (!conversation) return null;

  // A guest capability must not inherit the customer's authority after claim.
  if (
    scope.guestIdentityId &&
    conversation.guest_identity_id !== scope.guestIdentityId
  )
    return null;

  // Recheck after acquiring the lock, since another sender or AI toggle may
  // have committed while this operation was waiting.
  if (!(await readConversationMemoryData(db, scope))) return null;

  if (scope.guestIdentityId) {
    const origin = await db
      .selectFrom("messages")
      .select("id")
      .where("id", "=", scope.customerMessageId)
      .where("guest_origin", "=", true)
      .executeTakeFirst();

    if (!origin) return null;
  }

  if (scope.jobLease)
    await assertImageMessageJobLeaseData(db, scope.jobLease, abortSignal);

  abortSignal?.throwIfAborted();

  return conversation;
}

export async function readBookingDraftData(
  db: Kysely<DB>,
  conversationId: string,
) {
  const row = await db
    .selectFrom("booking_requests")
    .innerJoin("conversations as c", (join) =>
      join
        .onRef("c.booking_request_id", "=", "booking_requests.id")
        .onRef("c.organizer_id", "=", "booking_requests.organizer_id"),
    )
    .select([
      "booking_requests.id",
      "event_type",
      "duration_mode",
      "requested_days",
      "time_zone",
      "guest_count",
      "contact_name",
      "phone_number",
      "preferred_venue_location",
      "special_requests",
      "package_id",
      "budget",
      "requested_services",
      "venue_id",
      "inquiry_details",
      "c.organizer_id",
    ])
    .select(
      organizerAssistantPredicate("c.ai_handoff").as("is_organizer_assistant"),
    )
    .select(utcTimestampSql("booking_requests.updated_at").as("revision"))
    .where("c.id", "=", conversationId)
    .where(
      sql<boolean>`(not ${organizerAssistantPredicate("c.ai_handoff")} or c.customer_id is not distinct from booking_requests.customer_id)`,
    )
    .where("submitted_at", "is", null)
    .executeTakeFirst();

  if (!row) return null;

  const notes = row.special_requests ?? undefined;
  const legacyNotes = notes && notes.length > MAX_SPECIAL_REQUESTS_LENGTH;
  const details = row.is_organizer_assistant
    ? assistantDraftDetailsSchema.parse(row.inquiry_details)
    : undefined;

  const fields = bookingDraftFieldsSchema.parse({
    eventType: row.event_type ?? undefined,
    durationMode: row.duration_mode ?? undefined,
    requestedDates: row.requested_days
      ? requestedDaysSchema.parse(row.requested_days).map((day) => day.date)
      : undefined,
    timeZone: row.time_zone ?? undefined,
    guestCount: row.guest_count ?? undefined,
    contactName: row.contact_name ?? undefined,
    phoneNumber: row.phone_number ?? undefined,
    preferredVenueLocation: row.preferred_venue_location ?? undefined,
    specialRequests: legacyNotes ? undefined : notes,
    packageId: row.package_id ?? undefined,
    budget: row.budget ?? undefined,
    requestedServices: row.requested_services ?? undefined,
    dateFlexible: details?.dateFlexible,
    datePreference: details?.datePreference,
    venueMode: details?.venueMode,
    venueId: details ? (row.venue_id ?? undefined) : undefined,
  });

  // Migration merges the old draft's two note fields without dropping text.
  if (legacyNotes) fields.specialRequests = notes;

  return {
    id: row.id,
    revision: row.revision,
    fields,
    organizer: details
      ? { id: row.organizer_id, submissionKey: details.submissionKey }
      : undefined,
  };
}
