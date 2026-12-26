import { publiclyVisibleOrganizer } from "../../data/organizer-subscriptions/subscription-expiry.js";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { InquiryInput } from "../../controllers/organizers/schemas.js";
import {
  createBookingRequestInTransaction,
  lockBookingConversation,
} from "../booking-requests/create-booking-request.js";
import { submittedDayTimesError } from "../booking-requests/requested-day-times.js";
import { error } from "../booking-requests/booking-request-rules.js";
import { publishConversationMessageData } from "../../data/messages/publish-conversation-message.js";
import { hasBookingSubmissionSource } from "../../data/booking-requests/submission-source.js";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";

type InquiryResult =
  | { inquiryId: string; conversationId: string }
  | { message: string; status: 400 | 404 | 409 }
  | { message: string; code: "storefront_closed" }
  | {
      message: string;
      status: 400 | 404 | 409;
      code: "listing_unavailable";
      resourceId: string;
    };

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
): Promise<InquiryResult> {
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
    .select("b.id as inquiryId")
    .select(hasBookingSubmissionSource("b", "storefront").as("is_storefront"))
    .where("b.submission_key", "=", input.submissionKey)
    .where("b.submitted_at", "is not", null)
    .where("b.organizer_id", "=", organizerId)
    .where("b.customer_id", "=", customerId)
    .executeTakeFirst();

  if (prior) {
    if (!prior.is_storefront)
      return error("This submission belongs to another source", 409);

    const conversation = await trx
      .selectFrom("conversations")
      .select("id")
      .where("booking_request_id", "=", prior.inquiryId)
      .where("organizer_id", "=", organizerId)
      .where("customer_id", "=", customerId)
      .where((eb) => eb.not(organizerAssistantPredicate("ai_handoff")))
      .executeTakeFirst();

    if (!conversation || (lockedThread && conversation.id !== lockedThread.id))
      return error("This submission belongs to another conversation", 409);

    return { inquiryId: prior.inquiryId, conversationId: conversation.id };
  }

  if (!assistantDraft) {
    const invalid = submittedDayTimesError(input.requestedDays, input.timeZone);

    if (invalid) return error(invalid, 400);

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

  const organizer = await trx
    .selectFrom("organizers")
    .select("id")
    .where("id", "=", organizerId)
    .where(publiclyVisibleOrganizer("organizers"))
    .forShare()
    .executeTakeFirst();

  if (!organizer)
    return {
      message: "This organizer is unavailable for new inquiries.",
      code: "storefront_closed",
    } as const;

  const row = await createBookingRequestInTransaction(
    trx,
    customerId,
    {
      ...input,
      specialRequests: input.notes,
    },
    { budget: input.budget },
    {
      organizerId,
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

  const opening = await trx
    .insertInto("messages")
    .values({
      conversation_id: conversation.id,
      sender_id: customerId,
      sender_role: "customer",
      created_at: sql`clock_timestamp()`,
      body: input.notes || "I submitted an event inquiry.",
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
  };
}
