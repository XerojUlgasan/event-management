import { initialOrganizerId } from "../../constants/organizers.js";
import { isOrganizerExpiredData } from "../../data/organizer-subscriptions/is-organizer-expired.js";
import { sql, type Kysely, type Transaction } from "kysely";
import { finishToolCallData } from "../../data/ai/finish-tool-call.js";
import {
  guardBookingDraftData,
  readBookingDraftData,
  type BookingDraftScope,
} from "../../data/messages/booking-draft-guard.js";
import {
  bookingConsentAttemptsData,
  bookingConsentDecisionSchema,
  matchesBookingConsentInput,
  readBookingReviewEvidenceData,
} from "../../data/messages/booking-review-evidence.js";
import { createAssistantMessageInTransactionData } from "../../data/messages/create-assistant-message.js";
import type { DB } from "../../db/types.js";
import { createBookingRequestInTransaction } from "./create-booking-request.js";
import { bookingRequestReceipt } from "./booking-chat-messages.js";
import {
  fallbackReplyLanguage,
  suggestedReplyCopy,
  usableSuggestedReplies,
} from "../messages/suggested-reply-copy.js";
import { resolveBookingDraft } from "./resolve-booking-draft.js";
import {
  createOrganizerInquiryInTransaction,
  lockOrganizerInquirySubmission,
} from "../organizers/create-inquiry.js";

export function submitReviewedBookingRequestService({
  db,
  scope,
  reviewMessageId,
  consentAttemptId,
  callId,
  turnId,
  abortSignal,
}: {
  db: Kysely<DB>;
  scope: BookingDraftScope;
  reviewMessageId: string | null;
  consentAttemptId: string | null;
  callId: string;
  turnId: string;
  abortSignal?: AbortSignal;
}) {
  return db.transaction().execute(async (trx) => {
    const conversation = await guardBookingDraftData(trx, scope, abortSignal);
    const receipt = await recoverSubmissionReceipt(trx, scope, callId);

    if (receipt) return receipt;

    if (!conversation) {
      throw new Error("Draft turn is no longer active");
    }

    async function finishWithoutSubmission<
      Status extends
        | "review_changed"
        | "sign_in_required"
        | "confirmation_required"
        | "storefront_closed"
        | "listing_unavailable",
    >(status: Status, resourceId?: string) {
      const output = { status, ...(resourceId ? { resourceId } : {}) };
      await finishToolCallData(trx, {
        id: callId,
        status: "succeeded",
        output,
      });
      abortSignal?.throwIfAborted();

      return output;
    }

    const customerId = conversation.customer_id;

    if (!customerId || scope.guestIdentityId)
      return finishWithoutSubmission("sign_in_required");

    if (!reviewMessageId) return finishWithoutSubmission("review_changed");

    const draft = await readBookingDraftData(trx, scope.conversationId);

    if (!draft || draft.revision !== scope.expectedRevision)
      return finishWithoutSubmission("review_changed");

    const review = await readBookingReviewEvidenceData(
      trx,
      scope,
      reviewMessageId,
      draft.id,
    );

    if (review.status !== "review_ready")
      return finishWithoutSubmission(review.status);

    const recordedConsent = consentAttemptId
      ? await bookingConsentAttemptsData(trx, scope.customerMessageId)
          .select(["input", "output"])
          .where("id", "=", consentAttemptId)
          .where("status", "=", "succeeded")
          .executeTakeFirst()
      : undefined;
    const decision = bookingConsentDecisionSchema.safeParse(
      recordedConsent?.output,
    );

    if (
      !matchesBookingConsentInput(recordedConsent?.input, review.input) ||
      !decision.success ||
      decision.data.intent !== "submit"
    )
      return finishWithoutSubmission("confirmation_required");

    // Keep the storefront lock order before locking the reviewed listings.
    if (draft.organizer)
      await lockOrganizerInquirySubmission(
        trx,
        draft.organizer.id,
        customerId,
        draft.organizer.submissionKey,
      );

    if (
      !draft.organizer &&
      (await isOrganizerExpiredData(trx, initialOrganizerId))
    )
      return finishWithoutSubmission("storefront_closed");

    const resolved = await resolveBookingDraft(
      trx,
      draft.fields,
      true,
      draft.organizer,
      draft.submissionKey,
    );

    if (draft.organizer) {
      if (!resolved.organizer)
        return finishWithoutSubmission("storefront_closed");

      const unavailable = resolved.unavailableListingIds[0];

      if (unavailable)
        return finishWithoutSubmission("listing_unavailable", unavailable);
    }

    if (review.catalogFingerprint !== resolved.catalogFingerprint)
      return finishWithoutSubmission("review_changed");

    abortSignal?.throwIfAborted();
    let bookingId: string;
    let organizerReceipt:
      { organizerName: string; conversationId: string } | undefined;

    if (draft.organizer) {
      if (!resolved.inquiryInput || !resolved.organizer)
        return finishWithoutSubmission("review_changed");

      const inquiry = await createOrganizerInquiryInTransaction(
        trx,
        draft.organizer.id,
        customerId,
        resolved.inquiryInput,
        { id: draft.id, conversationId: scope.conversationId },
      );

      if ("message" in inquiry) {
        if ("code" in inquiry && inquiry.code === "listing_unavailable")
          return finishWithoutSubmission(
            "listing_unavailable",
            inquiry.resourceId,
          );

        if ("code" in inquiry && inquiry.code === "storefront_closed")
          return finishWithoutSubmission("storefront_closed");

        return finishWithoutSubmission("review_changed");
      }

      bookingId = inquiry.inquiryId;
      organizerReceipt = {
        organizerName: resolved.organizer.name,
        conversationId: inquiry.conversationId,
      };
    } else {
      if (!resolved.createInput)
        return finishWithoutSubmission("review_changed");

      const booking = await createBookingRequestInTransaction(
        trx,
        customerId,
        { ...resolved.createInput, conversationId: scope.conversationId },
        {
          budget: draft.fields.budget,
        },
      );

      if ("message" in booking) {
        if ("code" in booking && booking.code === "storefront_closed")
          return finishWithoutSubmission("storefront_closed");

        return finishWithoutSubmission("review_changed");
      }

      bookingId = booking.id;
    }

    await finishToolCallData(trx, {
      id: callId,
      status: "succeeded",
      output: {
        status: "submitted",
        bookingId,
        ...(organizerReceipt
          ? { conversationId: organizerReceipt.conversationId }
          : {}),
      },
    });
    const receiptCopy = decision.data.receiptCopy;
    const body = bookingRequestReceipt(
      receiptCopy,
      organizerReceipt ??
        (conversation.organizer_name
          ? { organizerName: conversation.organizer_name }
          : undefined),
    );
    const translatedReply = usableSuggestedReplies([receiptCopy.nextReply]);
    const suggestedReplies =
      receiptCopy.style === "other"
        ? translatedReply.length
          ? translatedReply
          : suggestedReplyCopy(fallbackReplyLanguage([body])).receipt
        : suggestedReplyCopy(receiptCopy.style).receipt;
    const message = await createAssistantMessageInTransactionData(trx, {
      conversationId: scope.conversationId,
      toolTurn: { turnId, customerMessageId: scope.customerMessageId },
      body,
      suggestedReplies,
    });
    abortSignal?.throwIfAborted();

    return { status: "submitted" as const, message };
  });
}

async function recoverSubmissionReceipt(
  trx: Transaction<DB>,
  scope: BookingDraftScope,
  callId: string,
) {
  if (!scope.customerId || scope.guestIdentityId) return null;

  const saved = await trx
    .selectFrom("messages as reply")
    .innerJoin("conversations as c", "c.id", "reply.conversation_id")
    .innerJoin(
      "messages as approval",
      "approval.id",
      "reply.reply_to_message_id",
    )
    .innerJoin(
      "ai_tool_calls as action",
      "action.assistant_message_id",
      "reply.id",
    )
    .selectAll("reply")
    .select(["action.id as callId", "action.output as output"])
    .where("c.id", "=", scope.conversationId)
    .where("c.customer_id", "=", scope.customerId)
    .where("approval.conversation_id", "=", scope.conversationId)
    .where("approval.id", "=", scope.customerMessageId)
    .where("approval.sender_id", "=", scope.customerId)
    .where("approval.guest_origin", "=", false)
    .whereRef("action.customer_message_id", "=", "approval.id")
    .where("action.tool_name", "=", "submitBookingRequest")
    .where("action.status", "=", "succeeded")
    .where(sql<boolean>`action.output->>'status' = 'submitted'`)
    .orderBy(sql<boolean>`action.id = ${callId}`, "desc")
    .executeTakeFirst();

  if (!saved) return null;

  const { callId: savedCallId, output, ...message } = saved;

  if (savedCallId !== callId) {
    await finishToolCallData(trx, { id: callId, status: "succeeded", output });
    await trx
      .updateTable("ai_tool_calls")
      .set({ assistant_message_id: message.id })
      .where("id", "=", callId)
      .execute();
  }

  return {
    status: "submitted" as const,
    message: { ...message, sender_display_name: null, sender_email: null },
  };
}
