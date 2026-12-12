import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { InquiryInput } from "../../controllers/organizers/schemas.js";
import { readBookingDraftCatalog } from "../../data/booking-requests/read-booking-draft-catalog.js";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import { canvasServiceIds } from "../../utils/catalog-canvas.js";
import {
  createBookingRequestInTransaction,
  lockBookingConversation,
} from "../booking-requests/create-booking-request.js";
import { error } from "../booking-requests/booking-request-rules.js";
import { publishConversationMessageData } from "../../data/messages/publish-conversation-message.js";

export async function createOrganizerInquiry(
  db: Kysely<DB>,
  organizerId: string,
  customerId: string,
  input: InquiryInput,
) {
  return db
    .transaction()
    .execute((trx) =>
      createOrganizerInquiryInTransaction(trx, organizerId, customerId, input),
    );
}

export function lockOrganizerInquirySubmission(
  trx: Transaction<DB>,
  organizerId: string,
  customerId: string,
  submissionKey: string,
) {
  const key = `storefront:${organizerId}:${customerId}:${submissionKey}`;

  return sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(
    trx,
  );
}

export async function createOrganizerInquiryInTransaction(
  trx: Transaction<DB>,
  organizerId: string,
  customerId: string,
  input: InquiryInput,
  assistantDraft?: { id: string; conversationId: string },
) {
  // Legacy forms and the assistant lock the thread before validating listings.
  const lockedThread = input.conversationId
    ? await lockBookingConversation(
        trx,
        input.conversationId,
        customerId,
        organizerId,
      )
    : undefined;

  if (input.conversationId && !lockedThread)
    return error("Conversation is unavailable", 409);

  await lockOrganizerInquirySubmission(
    trx,
    organizerId,
    customerId,
    input.submissionKey,
  );

  const prior = await trx
    .selectFrom("booking_requests as b")
    .innerJoin("conversations as c", (join) =>
      join
        .onRef("c.booking_request_id", "=", "b.id")
        .onRef("c.organizer_id", "=", "b.organizer_id")
        .onRef("c.customer_id", "=", "b.customer_id"),
    )
    .select(["b.id as inquiryId", "c.id as conversationId", "b.reference"])
    .where("b.submission_key", "=", input.submissionKey)
    .where("b.submitted_at", "is not", null)
    .where("b.organizer_id", "=", organizerId)
    .where("b.customer_id", "=", customerId)
    .executeTakeFirst();

  if (prior) {
    if (lockedThread && prior.conversationId !== lockedThread.id)
      return error("This submission belongs to another conversation", 409);

    return prior;
  }

  if (!assistantDraft) {
    const pending = await trx
      .selectFrom("booking_requests")
      .select("id")
      .where("organizer_id", "=", organizerId)
      .where("customer_id", "=", customerId)
      .where("submission_key", "=", input.submissionKey)
      .where("submitted_at", "is", null)
      .executeTakeFirst();

    if (pending && pending.id !== lockedThread?.booking_request_id)
      return error("This submission belongs to another conversation", 409);
  }

  if (lockedThread?.booking_request_id) {
    const draft = await trx
      .selectFrom("booking_requests")
      .select("id")
      .where("id", "=", lockedThread.booking_request_id)
      .where("customer_id", "=", customerId)
      .where("organizer_id", "=", organizerId)
      .where("submitted_at", "is", null)
      .executeTakeFirst();

    if (!draft) return error("This conversation already has an inquiry", 409);
  }

  const choices = input.services ?? [];

  const { organizer, pkg, venue, services } = await readBookingDraftCatalog(
    trx,
    input.packageId,
    choices.flatMap(({ serviceId }) => (serviceId ? [serviceId] : [])),
    true,
    { id: organizerId, venueId: input.venueId },
  );

  if (!organizer)
    return {
      message: "This organizer is unavailable for new inquiries.",
      code: "storefront_closed",
    } as const;

  const unavailable = (resourceId: string) => ({
    message:
      "A selected listing is no longer available. Choose another listing.",
    code: "listing_unavailable" as const,
    resourceId,
  });

  if (input.packageId && !pkg) return unavailable(input.packageId);

  if (input.venueId && !venue) return unavailable(input.venueId);

  const included = pkg
    ? canvasServiceIds(storedSectionsSchema.parse(pkg.canvas))
    : new Set<string>();
  const requestedServices = [];

  for (const choice of choices) {
    const service = choice.serviceId
      ? services.get(choice.serviceId)
      : undefined;

    if (choice.serviceId && !service) return unavailable(choice.serviceId);

    requestedServices.push({
      serviceId: service?.id ?? null,
      name: service?.name ?? choice.customName!,
      hours: choice.requestedHours ?? null,
      notes: choice.notes ?? null,
      included: !!service && included.has(service.id),
      updatedAt: service?.revision ?? null,
      catalogPricing: service?.catalogPricing,
    });
  }

  const row = await createBookingRequestInTransaction(
    trx,
    customerId,
    {
      packageId: input.packageId,
      eventType: input.eventType,
      requestedDays: input.requestedDays ?? [],
      dateFlexible: input.dateFlexible,
      datePreference: input.datePreference,
      timeZone: input.timeZone,
      guestCount: input.guestCount,
      contactName: input.contactName,
      phoneNumber: input.phoneNumber,
      preferredVenueLocation: input.venueDetails,
      specialRequests: input.notes,
    },
    {
      budget: input.budget,
      venue: venue ? { id: venue.id, name: venue.name } : null,
      venueMode: input.venueMode,
      requestedServices,
    },
    {
      organizerId: organizer.id,
      submissionKey: input.submissionKey,
      conversation: lockedThread,
      assistantDraft,
    },
  );

  if ("message" in row) return row;

  const conversation =
    lockedThread ??
    (await trx
      .selectFrom("conversations")
      .select("id")
      .where("organizer_id", "=", organizer.id)
      .where("booking_request_id", "=", row.id)
      .executeTakeFirstOrThrow());

  const names = [
    pkg?.name,
    venue?.name,
    ...requestedServices.map((service) => service.name),
  ].filter(Boolean);

  const opening = await trx
    .insertInto("messages")
    .values({
      conversation_id: conversation.id,
      sender_id: customerId,
      sender_role: "customer",
      created_at: sql`clock_timestamp()`,
      body: [
        input.notes || "I submitted an event inquiry.",
        names.length ? `Listings: ${names.join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    })
    .returning(["id", "created_at"])
    .executeTakeFirstOrThrow();

  await trx
    .updateTable("conversations")
    .set({ updated_at: opening.created_at })
    .where("id", "=", conversation.id)
    .execute();
  await publishConversationMessageData(trx, conversation.id, opening.id);

  return {
    inquiryId: row.id,
    conversationId: conversation.id,
    reference: row.reference,
  };
}
