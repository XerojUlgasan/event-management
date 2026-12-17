import { z } from "@hono/zod-openapi";
import { createPage } from "@event-management/contracts/pagination";
import type { Kysely } from "kysely";
import {
  findLatestSentQuotation,
  findQuoteData,
} from "../../data/quotations/find-quotation.js";
import type { DB } from "../../db/types.js";
import { encodePageCursor, parsePageCursor } from "../../utils/pagination.js";
import { serviceError } from "../../utils/service-result.js";
import { quotationDto } from "./review-quotation.js";

const positionSchema = z.object({ version: z.number().int().positive() });

export async function listQuotationService(
  db: Kysely<DB>,
  bookingId: string,
  actor: string,
  customer: boolean,
  input: {
    eventDayId: string;
    limit: number;
    cursor?: string;
    quotationId?: string;
  },
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const day = await trx
        .selectFrom("event_days as d")
        .innerJoin("booking_requests as b", "b.id", "d.booking_request_id")
        .select(["d.id", "b.customer_id"])
        .where("d.id", "=", input.eventDayId)
        .where("b.id", "=", bookingId)
        .where("b.submitted_at", "is not", null)
        .executeTakeFirst();

      if (!day || (customer && day.customer_id !== actor))
        return serviceError("Event day not found", 404);

      const scope = JSON.stringify([
        "quotation-history",
        bookingId,
        input.eventDayId,
        customer ? actor : "admin",
        input.quotationId ?? null,
      ]);
      const position = parsePageCursor(input.cursor, positionSchema, scope);
      let query = trx
        .selectFrom("event_days_quotations")
        .select(["id", "version"])
        .where("event_day_id", "=", input.eventDayId)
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

      const quotations = await Promise.all(
        page.items.map(async (row) =>
          quotationDto((await findQuoteData(trx, row.id))!),
        ),
      );

      const offer = await findLatestSentQuotation(trx, input.eventDayId);

      return {
        eventDayId: input.eventDayId,
        quotations,
        currentOffer: offer ? quotationDto(offer) : null,
        nextCursor: page.nextCursor,
      };
    });
}
