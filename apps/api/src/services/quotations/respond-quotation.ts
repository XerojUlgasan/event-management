import { randomUUID } from "node:crypto";
import type { QuotationResponseInput } from "@event-management/contracts/quotations";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import { serviceError } from "../../utils/service-result.js";
import { bookingQuotationDto } from "./booking-quotation.js";

export async function respondQuotationService(
  db: Kysely<DB>,
  id: string,
  actor: string,
  input: QuotationResponseInput,
) {
  return db.transaction().execute(async (trx) => {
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

    if (
      !quotation ||
      (input.action === "withdraw"
        ? !quotation.canWithdraw
        : !quotation.canRespond)
    )
      return serviceError("This quotation can no longer be answered", 409);

    if (input.action === "withdraw") {
      const confirmed = await trx
        .selectFrom("event_days")
        .select("id")
        .where("booking_request_id", "=", existing.booking_request_id)
        .where("status", "=", "scheduled")
        .executeTakeFirst();

      if (confirmed)
        return serviceError(
          "Acceptance cannot be withdrawn after confirmation",
          409,
        );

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

    const result = await bookingQuotationDto(trx, id);

    if (!result) throw new Error("Quotation could not be read");

    return result;
  });
}
