import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { sql } from "kysely";
import { createExpiryFixture } from "./helpers/expiry-fixture.js";
import { startToolCallData } from "../src/data/ai/start-tool-call.js";
import { finishToolCallData } from "../src/data/ai/finish-tool-call.js";
import {
  readBookingDraftData,
  type BookingDraftScope,
} from "../src/data/messages/booking-draft-guard.js";
import { updateBookingDraftData } from "../src/data/messages/booking-draft-update.js";
import { reviewBookingDraftData } from "../src/data/messages/booking-draft-review.js";
import { submitReviewedBookingRequestService } from "../src/services/booking-requests/submit-reviewed-booking-request.js";

test("reviewed assistant consent cannot submit after either organizer expires", async () => {
  const f = await createExpiryFixture();

  try {
    for (const [name, organizerId] of [
      ["AMAC", f.alphaId],
      ["storefront", f.betaId],
    ] as const) {
      const customer = await f.session(`consent-${name}`);
      const conversation = await f.db
        .insertInto("conversations")
        .values({
          organizer_id: organizerId,
          customer_id: customer.userId,
          ...(name === "storefront"
            ? { ai_handoff: JSON.stringify({ visibility: "customer_only" }) }
            : {}),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      async function begin(body: string): Promise<BookingDraftScope> {
        const message = await f.db
          .insertInto("messages")
          .values({
            conversation_id: conversation.id,
            sender_role: "customer",
            sender_id: customer.userId,
            body,
            created_at: sql<Date>`clock_timestamp()`,
          })
          .returning("id")
          .executeTakeFirstOrThrow();
        const chat = await f.db
          .selectFrom("conversations")
          .select("ai_version")
          .where("id", "=", conversation.id)
          .executeTakeFirstOrThrow();
        const draft = await readBookingDraftData(f.db, conversation.id);

        return {
          conversationId: conversation.id,
          customerId: customer.userId,
          customerMessageId: message.id,
          aiVersion: chat.ai_version,
          expectedRevision: draft?.revision ?? null,
        };
      }
      async function call(
        scope: BookingDraftScope,
        toolName: string,
        turnId = randomUUID(),
      ) {
        const { id } = await startToolCallData(f.db, {
          turnId,
          toolCallId: randomUUID(),
          customerMessageId: scope.customerMessageId,
          toolName,
          input: {},
        });

        return { db: f.db, scope, callId: id, turnId };
      }
      const service = await f.db
        .insertInto("services")
        .values({
          organizer_id: organizerId,
          slug: `service-${name.toLowerCase()}`,
          name: "Test service",
          description: "Service",
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const draftTurn = await begin("Review my event request");
      const turnId = randomUUID();
      const updated = await updateBookingDraftData({
        ...(await call(draftTurn, "updateBookingDraft", turnId)),
        patch: {
          eventType: "Wedding",
          timeZone: "Asia/Manila",
          contactName: "Test Buyer",
          phoneNumber: "09123456789",
          upsertDays: [
            {
              date: "2099-07-11",
              guestCount: 75,
              services: [{ serviceId: service.id, requestedHours: 2 }],
            },
          ],
        },
      });
      assert.ok(updated.status === "updated" || updated.status === "unchanged");
      draftTurn.expectedRevision = updated.revision;
      const review = await reviewBookingDraftData(
        await call(draftTurn, "reviewBookingDraft", turnId),
      );
      assert.equal(review.status, "review_ready", JSON.stringify(review));

      if (review.status !== "review_ready")
        throw new Error("Review unavailable");

      const consentTurn = await begin("Yes, submit");
      const draft = await readBookingDraftData(f.db, conversation.id);
      assert.ok(draft);
      const submitTurn = randomUUID();
      const attempt = await startToolCallData(f.db, {
        turnId: submitTurn,
        toolCallId: randomUUID(),
        customerMessageId: consentTurn.customerMessageId,
        toolName: "assessBookingConsent",
        input: {
          reviewMessageId: review.message.id,
          bookingId: draft.id,
          revision: draft.revision,
          aiVersion: consentTurn.aiVersion,
        },
      });
      await finishToolCallData(f.db, {
        id: attempt.id,
        status: "succeeded",
        output: { intent: "submit", receiptCopy: { style: "en" } },
      });
      await f.setExpiry(organizerId, "-1 second");
      const result = await submitReviewedBookingRequestService({
        ...(await call(consentTurn, "submitBookingRequest", submitTurn)),
        reviewMessageId: review.message.id,
        consentAttemptId: attempt.id,
      });
      assert.equal(result.status, "storefront_closed", name);
      const submitted = await f.db
        .selectFrom("booking_requests")
        .select("id")
        .where("customer_id", "=", customer.userId)
        .where("submitted_at", "is not", null)
        .execute();
      assert.deepEqual(submitted, [], name);
    }
  } finally {
    await f.close();
  }
});
