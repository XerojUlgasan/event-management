import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { publishConversationMessageData } from "../../data/messages/publish-conversation-message.js";
import type { CreateInput } from "../../controllers/booking-requests/schemas.js";
import { createBookingRequestInTransaction } from "./create-booking-request.js";
import { error } from "./booking-request-rules.js";

type StorefrontInquiry = Pick<
  CreateInput,
  "eventType" | "contactName" | "phoneNumber" | "timeZone"
> & {
  date: string;
  details: string;
  requestId: string;
  listing?: {
    collection: "packages" | "services" | "venues" | "showcases";
    slug: string;
  };
};

export async function createStorefrontInquiryService(
  db: Kysely<DB>,
  organizerSlug: string,
  customerId: string,
  input: StorefrontInquiry,
) {
  return db.transaction().execute(async (trx) => {
    const organizer = await trx
      .selectFrom("organizers")
      .select("id")
      .where("slug", "=", organizerSlug)
      .executeTakeFirst();

    if (!organizer) return error("Organizer not found", 404);

    const reference = `BR-${input.requestId.toUpperCase()}`;
    await sql`select pg_advisory_xact_lock(hashtextextended(${reference}, 0))`.execute(
      trx,
    );

    const previous = await trx
      .selectFrom("booking_requests as b")
      .innerJoin("conversations as c", "c.booking_request_id", "b.id")
      .where("b.reference", "=", reference)
      .select([
        "b.id as inquiryId",
        "c.id as conversationId",
        "b.organizer_id",
        "b.customer_id",
      ])
      .executeTakeFirst();

    if (previous) {
      if (
        previous.organizer_id !== organizer.id ||
        previous.customer_id !== customerId
      )
        return error("Inquiry request conflict", 409);

      return {
        inquiryId: previous.inquiryId,
        conversationId: previous.conversationId,
      };
    }

    const { listing } = input;
    let packageId: string | undefined;
    let listingName: string | undefined;

    if (listing?.collection === "showcases") {
      const showcase = await trx
        .selectFrom("showcase_records")
        .select("title")
        .where("organizer_id", "=", organizer.id)
        .where("slug", "=", listing.slug)
        .where("published_at", "is not", null)
        .executeTakeFirst();

      listingName = showcase?.title;
    } else if (listing) {
      const catalogItem = await trx
        .selectFrom(listing.collection)
        .select(["id", "name"])
        .where("organizer_id", "=", organizer.id)
        .where("slug", "=", listing.slug)
        .where("published_at", "is not", null)
        .where("archived_at", "is", null)
        .executeTakeFirst();

      listingName = catalogItem?.name;

      if (listing.collection === "packages") packageId = catalogItem?.id;
    }

    if (listing && listingName === undefined)
      return error("Listing not found", 404);

    const booking = await createBookingRequestInTransaction(
      trx,
      customerId,
      {
        packageId,
        eventType: input.eventType,
        contactName: input.contactName,
        phoneNumber: input.phoneNumber,
        timeZone: input.timeZone,
        durationMode: "one_day",
        requestedDays: [{ date: input.date }],
        specialRequests: input.details,
      },
      undefined,
      { organizerId: organizer.id, reference },
    );

    if ("message" in booking) return booking;

    const conversation = await trx
      .selectFrom("conversations")
      .select("id")
      .where("organizer_id", "=", organizer.id)
      .where("booking_request_id", "=", booking.id)
      .where("customer_id", "=", customerId)
      .executeTakeFirstOrThrow();

    const message = await trx
      .insertInto("messages")
      .values({
        conversation_id: conversation.id,
        sender_id: customerId,
        sender_role: "customer",
        body: listingName
          ? `${input.details}\n\nListing: ${listingName}`
          : input.details,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    await publishConversationMessageData(trx, conversation.id, message.id);

    return { inquiryId: booking.id, conversationId: conversation.id };
  });
}
