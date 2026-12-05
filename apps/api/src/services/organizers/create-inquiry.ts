import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { InquiryInput } from "../../controllers/organizers/schemas.js";
import {
  publishedPackages,
  publishedServices,
  publishedShowcases,
} from "../../data/organizers/organizers.js";
import { createBookingRequestInTransaction } from "../booking-requests/create-booking-request.js";
import { publishConversationMessageData } from "../../data/messages/publish-conversation-message.js";
import { activeVenues } from "../../data/venues/venue-queries.js";

export async function createOrganizerInquiry(
  db: Kysely<DB>,
  organizerId: string,
  customerId: string,
  input: InquiryInput,
) {
  return db.transaction().execute(async (trx) => {
    const submissionKey = `storefront:${organizerId}:${customerId}:${input.requestId}`;
    await sql`select pg_advisory_xact_lock(hashtextextended(${submissionKey}, 0))`.execute(
      trx,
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
      .where("b.storefront_request_id", "=", input.requestId)
      .where("b.organizer_id", "=", organizerId)
      .where("b.customer_id", "=", customerId)
      .executeTakeFirst();

    if (prior) return prior;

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

    const choice = input.listing;
    let packageId: string | undefined;
    let listingName: string | undefined;

    if (choice) {
      const listing = await (choice.collection === "packages"
        ? publishedPackages(trx, organizer.id)
            .select(["id", "name"])
            .where("id", "=", choice.id)
            .forUpdate()
            .executeTakeFirst()
        : choice.collection === "services"
          ? publishedServices(trx, organizer.id)
              .select(["id", "name"])
              .where("id", "=", choice.id)
              .forUpdate()
              .executeTakeFirst()
          : choice.collection === "venues"
            ? activeVenues(trx, organizer.id)
                .select(["id", "name"])
                .where("id", "=", choice.id)
                .where("published_at", "is not", null)
                .forUpdate()
                .executeTakeFirst()
            : publishedShowcases(trx, organizer.id)
                .select(["id", "title as name"])
                .where("id", "=", choice.id)
                .forUpdate()
                .executeTakeFirst());

      if (!listing)
        return {
          message:
            "This listing is no longer available. Choose another listing to review your saved details.",
          code: "listing_unavailable",
        } as const;

      listingName = listing.name;

      if (choice.collection === "packages") packageId = listing.id;
    }

    const row = await createBookingRequestInTransaction(
      trx,
      customerId,
      {
        packageId,
        eventType: input.eventType,
        durationMode:
          input.requestedDays.length === 1 ? "one_day" : "multi_day",
        requestedDays: input.requestedDays,
        timeZone: input.timeZone,
        guestCount: input.guestCount,
        contactName: input.contactName,
        phoneNumber: input.phoneNumber,
        preferredVenueLocation: input.preferredLocation,
        specialRequests: input.details,
      },
      { budget: input.budget, requestedServices: [] },
      { organizerId: organizer.id, requestId: input.requestId },
    );

    if ("message" in row) return row;

    const conversation = await trx
      .selectFrom("conversations")
      .select("id")
      .where("organizer_id", "=", organizer.id)
      .where("booking_request_id", "=", row.id)
      .executeTakeFirstOrThrow();

    // Keep the selected listing visible in the opening message.
    const opening = await trx
      .insertInto("messages")
      .values({
        conversation_id: conversation.id,
        sender_id: customerId,
        sender_role: "customer",
        body: input.details
          ? listingName
            ? `${input.details}\n\nListing: ${listingName}`
            : input.details
          : listingName
            ? `I submitted an inquiry about ${listingName}.`
            : "I submitted a custom event inquiry.",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await publishConversationMessageData(trx, conversation.id, opening.id);

    return {
      inquiryId: row.id,
      conversationId: conversation.id,
      reference: row.reference,
    };
  });
}
