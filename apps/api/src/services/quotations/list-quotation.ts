import { z } from "@hono/zod-openapi";
import { createPage } from "@event-management/contracts/pagination";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { encodePageCursor, parsePageCursor } from "../../utils/pagination.js";
import { serviceError } from "../../utils/service-result.js";
import { bookingQuotationDto } from "./booking-quotation.js";
import { reconcileBookingCheckouts } from "../booking-payments/fulfill.js";

const positionSchema = z.object({ version: z.number().int().positive() });

export async function listQuotationService(
  db: Kysely<DB>,
  bookingId: string,
  actor: string,
  customer: boolean,
  input: { limit: number; cursor?: string; quotationId?: string },
) {
  if (customer) {
    const owned = await db
      .selectFrom("booking_requests")
      .select("id")
      .where("id", "=", bookingId)
      .where("submitted_at", "is not", null)
      .where("customer_id", "=", actor)
      .executeTakeFirst();

    if (owned) await reconcileBookingCheckouts(db, owned.id);
  }

  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const booking = await trx
        .selectFrom("booking_requests")
        .select("customer_id")
        .where("id", "=", bookingId)
        .where("submitted_at", "is not", null)
        .executeTakeFirst();

      if (!booking || (customer && booking.customer_id !== actor))
        return serviceError("Booking request not found", 404);

      const scope = JSON.stringify([
        "quotation-history",
        bookingId,
        customer ? actor : "admin",
        input.quotationId ?? null,
      ]);
      const position = parsePageCursor(input.cursor, positionSchema, scope);
      let query = trx
        .selectFrom("booking_quotations")
        .select(["id", "version"])
        .where("booking_request_id", "=", bookingId)
        .where("status", "!=", "draft");

      if (input.quotationId) query = query.where("id", "=", input.quotationId);

      if (position) query = query.where("version", "<", position.version);

      const rows = await query
        .orderBy("version", "desc")
        .limit(input.limit + 1)
        .execute();

      const page = createPage(rows, input.limit, (row) =>
        encodePageCursor(scope, { version: row.version }),
      );

      const options = { includeCheckoutClock: customer };

      const quotations = await Promise.all(
        page.items.map(
          async (row) => (await bookingQuotationDto(trx, row.id, options))!,
        ),
      );

      const offer = await trx
        .selectFrom("booking_quotations")
        .select("id")
        .where("booking_request_id", "=", bookingId)
        .where("status", "=", "sent")
        .executeTakeFirst();

      return {
        bookingRequestId: bookingId,
        quotations,
        currentOffer: offer
          ? ((await bookingQuotationDto(trx, offer.id, options)) ?? null)
          : null,
        nextCursor: page.nextCursor,
      };
    });
}
