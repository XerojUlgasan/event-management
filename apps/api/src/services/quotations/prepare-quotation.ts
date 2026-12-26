import {
  quotationItemInputSchema,
  type QuotationItemInput,
} from "@event-management/contracts/quotations";
import type { Kysely } from "kysely";
import { quotationItemAmount } from "../../data/quotations/find-quotation.js";
import type { DB, EventDaysQuotationsItems } from "../../db/types.js";
import type { Selectable } from "kysely";
import { dailyBasis, draftRevision } from "./daily-quotation.js";
import { serviceError } from "../../utils/service-result.js";

export function draftItem(
  row: Selectable<EventDaysQuotationsItems>,
): QuotationItemInput {
  return quotationItemInputSchema.parse({
    id: row.id,
    type: row.item_type,
    packageId: row.package_id,
    venueId: row.venue_id,
    serviceId: row.service_id,
    name: row.name,
    description: row.description,
    fixedPriceMinor: Number(row.fixed_price_minor),
    totalHours: row.total_hours === null ? null : Number(row.total_hours),
    sortOrder: row.sort_order,
  });
}

export async function prepareQuotationService(
  db: Kysely<DB>,
  bookingId: string,
  eventDayId: string,
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const basis = await dailyBasis(trx, bookingId, eventDayId);

      if (!basis) return serviceError("Event day not found", 404);

      const draftRows = basis.draft
        ? await trx
            .selectFrom("event_days_quotations_items")
            .selectAll()
            .where("quotation_id", "=", basis.draft.id)
            .orderBy("sort_order")
            .orderBy("id")
            .execute()
        : [];

      const items = basis.items.map((item) => {
        const validHours =
          item.totalHours === null ||
          (Number.isSafeInteger(item.totalHours) && item.totalHours > 0);
        const safeItem = validHours ? item : { ...item, totalHours: null };
        const amount = validHours ? quotationItemAmount(safeItem) : null;
        const line =
          item.type === "service" && item.serviceId && !basis.agreed
            ? basis.serviceLines.get(item.serviceId)
            : undefined;

        const inactive =
          !basis.agreed &&
          ((item.type === "package" && basis.pkg?.archived_at) ||
            (item.type === "venue" && basis.venue?.archived_at) ||
            (item.type === "service" &&
              basis.services.find((s) => s.id === item.serviceId)
                ?.archived_at));

        const blockers = inactive
          ? [`${item.name} is unavailable`]
          : line && !line.ok
            ? [line.message]
            : amount === null
              ? [`Set valid pricing and whole hours for ${item.name}`]
              : [];

        return {
          item: safeItem,
          amountMinor: inactive ? null : amount,
          blockers,
        };
      });

      return {
        bookingRequestId: bookingId,
        eventDayId,
        agreedAmountMinor: basis.agreed?.total_amount_minor ?? null,
        expectedScopeRevision: basis.scopeRevision,
        expectedPricingRevision: basis.pricingRevision,
        expectedDayUpdatedAt: basis.day.revision,
        currentOffer: basis.offer
          ? { id: basis.offer.id, updatedAt: basis.offer.revision }
          : null,
        blockers: [
          ...(basis.day.workflow_closed_at
            ? ["This event day is closed for quotation"]
            : []),
          ...(!["requested", "scheduled"].includes(basis.day.status)
            ? ["This event day is closed for quotation"]
            : []),
          ...items.flatMap((item) => item.blockers),
        ],
        items,
        draft: basis.draft
          ? {
              eventDayId,
              revision: draftRevision(
                basis.draft.id,
                basis.draft.revision_timestamp,
              ),
              terms: basis.draft.terms,
              reviewedAt: (() => {
                const snapshot =
                  typeof basis.draft.day_snapshot === "string"
                    ? JSON.parse(basis.draft.day_snapshot)
                    : basis.draft.day_snapshot;

                return snapshot.scopeRevision === basis.scopeRevision &&
                  snapshot.pricingRevision === basis.pricingRevision
                  ? (basis.draft.reviewed_at?.toISOString() ?? null)
                  : null;
              })(),
              revisionReason: basis.draft.revision_reason,
              items: draftRows.map(draftItem),
            }
          : null,
      };
    });
}
