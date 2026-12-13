import { noInquiryPlanning } from "@event-management/contracts/inquiry-workflow";
import { hasBookingPlanningScope } from "../../data/booking-requests/booking-planning-scope.js";
import {
  quotationEventScope,
  quotationScopeRevision,
} from "../../data/booking-requests/quotation-event-scope.js";
import { resolveBookingPackageData } from "../../data/booking-requests/resolve-booking-package.js";
import { sql, type Kysely } from "kysely";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import {
  quotationInputItemsSchema,
  type saveDraftBody,
} from "../../controllers/quotations/schemas.js";
import { lockBookingRequestData } from "../../data/booking-requests/lock-booking-request.js";
import { listRequestedDaySchedulesData } from "../../data/booking-requests/list-requested-day-schedules.js";
import { selectInquiryWorkflow } from "../../data/inquiries/select-inquiry-workflow.js";
import { latestDeliveredQuoteData } from "../../data/quotations/list-quotations.js";
import type { DB } from "../../db/types.js";
import { closed, failure, quotationDayLinkError } from "./quotation-context.js";

export function saveInquiryQuotationDraft(
  db: Kysely<DB>,
  id: string,
  organizerId: string,
  input: z.infer<typeof saveDraftBody>,
) {
  return db.transaction().execute(async (trx) => {
    const booking = await lockBookingRequestData(trx, id);

    if (!booking || booking.organizer_id !== organizerId)
      return failure("Inquiry not found", 404);

    const workflow = await selectInquiryWorkflow(trx, id)
      .select([
        "brief.confirmed_at",
        "workflow.closed_at",
        sql<string | null>`workflow.details #>> '{quotationDraft,revision}'`.as(
          "quotation_draft_revision",
        ),
      ])
      .executeTakeFirst();

    if (closed(booking) || workflow?.closed_at || workflow?.confirmed_at)
      return failure("This inquiry is closed", 409);

    const pkg = await resolveBookingPackageData(trx, booking);

    if (!(await hasBookingPlanningScope(trx, booking, pkg)))
      return failure(noInquiryPlanning, 409);

    const quote = await latestDeliveredQuoteData(trx, id);

    if (
      (workflow?.quotation_draft_revision ?? null) !==
        input.expectedDraftRevision ||
      (quote?.id ?? null) !== (input.currentOffer?.id ?? null) ||
      (quote?.revision ?? null) !== (input.currentOffer?.updatedAt ?? null) ||
      pkg?.archived_at ||
      (pkg?.id ?? null) !== (input.packageId?.toLowerCase() ?? null) ||
      (pkg?.updated_at.toISOString() ?? null) !==
        input.expectedPackageUpdatedAt ||
      booking.revision !== input.expectedBookingUpdatedAt
    )
      return failure(
        "The inquiry or quotation draft changed. Refresh before saving",
        409,
      );

    if (
      input.expectedScopeRevision !==
      quotationScopeRevision(
        await quotationEventScope(trx, booking, pkg, input.terms ?? null),
      )
    )
      return failure(
        "The event scope changed. Refresh the quotation and review it again",
        409,
      );

    const items = quotationInputItemsSchema.safeParse(input.items);

    if (!items.success) return failure("Invalid manual quotation items", 400);

    if (items.data.some((item) => item.eventDayId != null)) {
      const days = await listRequestedDaySchedulesData(trx, [booking.id]);
      const invalidDay = quotationDayLinkError(
        items.data,
        days.get(booking.id) ?? [],
      );

      if (invalidDay) return invalidDay;
    }

    const draft = {
      revision: randomUUID(),
      items: items.data,
      revisionReason: input.revisionReason,
      terms: input.terms ?? null,
    };
    await trx
      .insertInto("inquiry_workflows")
      .values({
        booking_request_id: id,
        organizer_id: organizerId,
        details: JSON.stringify({ quotationDraft: draft }),
      })
      .onConflict((oc) =>
        oc.column("booking_request_id").doUpdateSet({
          details: sql`inquiry_workflows.details || excluded.details`,
        }),
      )
      .execute();

    return { draft };
  });
}
