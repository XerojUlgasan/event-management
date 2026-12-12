import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { InquiryInput } from "../../controllers/organizers/schemas.js";
import {
  publishedPackages,
  publishedServices,
} from "../../data/organizers/organizers.js";
import {
  createBookingRequestInTransaction,
  lockBookingConversation,
} from "../booking-requests/create-booking-request.js";
import { error } from "../booking-requests/booking-request-rules.js";
import { publishConversationMessageData } from "../../data/messages/publish-conversation-message.js";
import { activeVenues } from "../../data/venues/venue-queries.js";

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
    .where("b.organizer_id", "=", organizerId)
    .where("b.customer_id", "=", customerId)
    .executeTakeFirst();

  if (prior) {
    if (lockedThread && prior.conversationId !== lockedThread.id)
      return error("This submission belongs to another conversation", 409);

    return prior;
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

  const organizer = await trx
    .selectFrom("organizers")
    .select("id")
    .where("id", "=", organizerId)
    .where("published_at", "is not", null)
    .forShare()
    .executeTakeFirst();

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

  const pkg = input.packageId
    ? await publishedPackages(trx, organizer.id)
        .select(["id", "name"])
        .where("id", "=", input.packageId)
        .forUpdate()
        .executeTakeFirst()
    : undefined;

  if (input.packageId && !pkg) return unavailable(input.packageId);

  const venue = input.venueId
    ? await activeVenues(trx, organizer.id)
        .select(["id", "name"])
        .where("id", "=", input.venueId)
        .where("published_at", "is not", null)
        .forUpdate()
        .executeTakeFirst()
    : undefined;

  if (input.venueId && !venue) return unavailable(input.venueId);

  const choices = input.services ?? [];

  const selected = choices.length
    ? await publishedServices(trx, organizer.id)
        .select(["id", "name", "updated_at"])
        .where(
          "id",
          "in",
          choices.map((item) => item.serviceId),
        )
        .orderBy("id")
        .forUpdate()
        .execute()
    : [];

  const services = new Map(selected.map((service) => [service.id, service]));

  for (const choice of choices)
    if (!services.has(choice.serviceId)) return unavailable(choice.serviceId);

  const inquiryDetails = {
    contact: { name: input.contactName, phoneNumber: input.phoneNumber },
    dateFlexible: input.dateFlexible ?? false,
    datePreference: input.datePreference ?? null,
    package: pkg ?? null,
    venue: venue ?? null,
    services: choices.map((choice) => ({
      serviceId: choice.serviceId,
      name: services.get(choice.serviceId)!.name,
      requestedHours: choice.requestedHours ?? null,
    })),
    venueMode: input.venueMode ?? null,
    venueDetails: input.venueDetails ?? null,
    notes: input.notes ?? null,
    budget: input.budget ?? null,
  };

  const days = input.requestedDays ?? [];

  const row = await createBookingRequestInTransaction(
    trx,
    customerId,
    {
      packageId: input.packageId,
      eventType: input.eventType,
      durationMode: days.length > 1 ? "multi_day" : "one_day",
      requestedDays: days,
      timeZone: input.timeZone,
      guestCount: input.guestCount,
      contactName: input.contactName,
      phoneNumber: input.phoneNumber,
      preferredVenueLocation: input.venueDetails,
      specialRequests: input.notes,
    },
    {
      budget: input.budget,
      venueId: venue?.id,
      requestedServices: choices.map((choice) => ({
        serviceId: choice.serviceId,
        name: services.get(choice.serviceId)!.name,
        hours: choice.requestedHours ?? null,
        notes: null,
        included: false,
        updatedAt: services.get(choice.serviceId)!.updated_at.toISOString(),
      })),
      inquiryDetails,
    },
    {
      organizerId: organizer.id,
      submissionKey: input.submissionKey,
      conversation: lockedThread,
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
    ...inquiryDetails.services.map((service) => service.name),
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
