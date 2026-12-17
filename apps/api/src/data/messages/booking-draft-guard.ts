import { initialOrganizerId } from "../../constants/organizers.js";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  assistantDraftDetailsSchema,
  bookingDraftFieldsSchema,
} from "@event-management/contracts/booking-draft";
import { readBookingIntakeData } from "../booking-requests/booking-intake.js";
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
    .select((eb) =>
      eb
        .selectFrom("organizers")
        .select("name")
        .whereRef("organizers.id", "=", "conversations.organizer_id")
        .as("organizer_name"),
    )
    .where("id", "=", scope.conversationId)
    .forUpdate()
    .executeTakeFirst();

  if (
    !conversation?.organizer_id ||
    (conversation.organizer_id !== initialOrganizerId &&
      !conversation.is_organizer_assistant &&
      !conversation.booking_request_id)
  )
    return null;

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

  return { ...conversation, organizer_id: conversation.organizer_id };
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
      "time_zone",
      "package_id",
      "submission_key",
      "venue_id",
      "inquiry_details",
      "booking_requests.organizer_id",
    ])
    .select(
      organizerAssistantPredicate("c.ai_handoff").as("is_organizer_assistant"),
    )
    .select(utcTimestampSql("booking_requests.updated_at").as("revision"))
    .where("c.id", "=", conversationId)
    .where(
      sql<boolean>`c.customer_id is not distinct from booking_requests.customer_id`,
    )
    .where("submitted_at", "is", null)
    .executeTakeFirst();

  if (!row) return null;

  const details = assistantDraftDetailsSchema.parse(row.inquiry_details);
  const { days, services } = await readBookingIntakeData(db, row);

  const fields = bookingDraftFieldsSchema.parse({
    eventType: row.event_type ?? undefined,
    dateIntent: details.dateIntent,
    requestedDates: days.length ? days.map(({ date }) => date) : undefined,
    timeZone: row.time_zone ?? undefined,
    guestCount: details.guestCount,
    contactName: details.contact?.name,
    phoneNumber: details.contact?.phoneNumber,
    preferredVenueLocation: details.venuePreference,
    specialRequests: details.notes,
    packageId: row.package_id ?? undefined,
    budget: details.budget,
    requestedServices: services.length
      ? services.map((service) => ({
          ...(service.service_id
            ? { serviceId: service.service_id }
            : { customName: service.service_name }),
          hours:
            service.requested_hours === null
              ? undefined
              : Number(service.requested_hours),
          notes: service.notes ?? undefined,
        }))
      : undefined,
    dateFlexible: details.dateFlexible,
    datePreference: details.datePreference,
    venueMode: details.venueMode,
    venueId: row.venue_id ?? undefined,
  });

  if (row.is_organizer_assistant && !row.submission_key)
    throw new Error("Organizer draft lacks a submission key");

  return {
    id: row.id,
    revision: row.revision,
    fields,
    organizer: row.is_organizer_assistant
      ? { id: row.organizer_id, submissionKey: row.submission_key! }
      : undefined,
  };
}
