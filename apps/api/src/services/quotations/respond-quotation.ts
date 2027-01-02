import { randomUUID } from "node:crypto";
import type { QuotationResponseInput } from "@event-management/contracts/quotations";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import { serviceError } from "../../utils/service-result.js";
import {
  bookingQuotationDto,
  quotationWasConfirmed,
} from "./booking-quotation.js";
import { autoConfirmBooking } from "../organizers/inquiry-confirmation.js";

export async function respondQuotationService(
  db: Kysely<DB>,
  id: string,
  actor: string,
  input: QuotationResponseInput,
) {
  const response = await db.transaction().execute(async (trx) => {
    const existing = await trx
      .selectFrom("booking_quotations as q")
      .innerJoin("booking_requests as b", "b.id", "q.booking_request_id")
      .select(["q.booking_request_id", "b.customer_id", "b.organizer_id"])
      .where("q.id", "=", id)
      .where("b.submitted_at", "is not", null)
      .where("q.status", "!=", "draft")
      .forUpdate("b")
      .executeTakeFirst();

    if (!existing || existing.customer_id !== actor)
      return serviceError("Quotation not found", 404);

    await trx
      .selectFrom("booking_quotations")
      .select("id")
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const quotation = await bookingQuotationDto(trx, id);

    if (input.action === "withdraw" && (await quotationWasConfirmed(trx, id)))
      return serviceError(
        "Acceptance cannot be withdrawn after confirmation",
        409,
      );

    if (
      !quotation ||
      (input.action === "withdraw"
        ? !quotation.canWithdraw
        : !quotation.canRespond)
    )
      return serviceError("This quotation can no longer be answered", 409);

    if (input.action === "withdraw") {
      await trx
        .updateTable("booking_quotations")
        .set({ withdrawn_at: new Date(), updated_at: new Date() })
        .where("id", "=", id)
        .execute();
    } else {
      await trx
        .updateTable("booking_quotations")
        .set({
          customer_response: input.action,
          response_message: input.message,
          responded_at: new Date(),
          responded_by: actor,
          updated_at: new Date(),
        })
        .where("id", "=", id)
        .execute();
    }

    // One quotation can be accepted and later withdrawn, so each answer is new.
    await createNotificationData(
      trx,
      { role: "admin", organizerId: existing.organizer_id },
      randomUUID(),
      {
        type: "quotation_responded",
        payload: {
          bookingRequestId: existing.booking_request_id,
          organizerId: existing.organizer_id,
          quotationId: id,
          response: input.action === "withdraw" ? "withdrawn" : input.action,
        },
      },
    );

    const result = await bookingQuotationDto(trx, id, {
      includeCheckoutClock: true,
    });

    if (!result) throw new Error("Quotation could not be read");

    return result;
  });

  // An applied earlier payment can already cover the down payment.
  if (
    "message" in response ||
    input.action !== "accepted" ||
    !response.payment.autoConfirm ||
    response.payment.dueMinor > 0
  )
    return response;

  try {
    await autoConfirmBooking(db, id);
  } catch {
    // The answer is saved; the organizer can still confirm by hand.
    console.error("Could not confirm the accepted booking automatically");

    return response;
  }

  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => (await bookingQuotationDto(trx, id)) ?? response);
}
