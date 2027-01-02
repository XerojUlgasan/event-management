import {
  quotationItemInputSchema,
  type QuotationItemInput,
} from "@event-management/contracts/quotations";
import type { Kysely } from "kysely";
import {
  mapQuotationLineFields,
  quotationItemAmount,
} from "../../data/quotations/find-quotation.js";
import type { DB, EventDaysQuotationsItems } from "../../db/types.js";
import type { Selectable } from "kysely";
import {
  dailyBasis,
  draftRevision,
  quotationItemKey,
} from "./daily-quotation.js";
import { serviceError } from "../../utils/service-result.js";
import { classifyQuotationPreparationBlockers } from "./quotation-preparation-blockers.js";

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
    ...mapQuotationLineFields(row),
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

      const closed =
        !!basis.day.workflow_closed_at ||
        ["cancelled", "declined"].includes(basis.day.booking_status) ||
        !["requested", "scheduled"].includes(basis.day.status);

      const preparedItems = basis.items.map((item) => {
        const validHours =
          item.totalHours === null ||
          (Number.isSafeInteger(item.totalHours) && item.totalHours > 0);
        const safeItem = validHours ? item : { ...item, totalHours: null };
        const amount = validHours ? quotationItemAmount(safeItem) : null;
        const key = quotationItemKey(item);
        const carried = basis.carriedKeys.has(key);
        const line =
          item.type === "service" && !carried
            ? basis.serviceBlockers.get(item.serviceId)
            : undefined;
        const inactive = !carried && basis.archivedKeys.has(key);

        const blockers = inactive
          ? [`${item.name} is unavailable`]
          : line
            ? [line]
            : amount === null
              ? [
                  item.type === "service" &&
                  item.part !== "base" &&
                  item.unitPriceMinor === null
                    ? `${item.name} is missing an excess rate`
                    : `Set a fixed price for ${item.name}`,
                ]
              : [];

        return {
          item: safeItem,
          amountMinor: inactive ? null : amount,
          blockers,
          repairablePrice:
            !inactive &&
            !line &&
            amount === null &&
            safeItem.part != null &&
            safeItem.part !== "base" &&
            safeItem.fixedPriceMinor === null,
        };
      });

      const items = preparedItems.map(({ item, amountMinor, blockers }) => ({
        item,
        amountMinor,
        blockers,
      }));

      return {
        bookingRequestId: bookingId,
        eventDayId,
        agreedAmountMinor: basis.agreed?.total_amount_minor ?? null,
        unpricedVenueExcessMinutes: basis.unpricedVenueExcessMinutes,
        unchangedExtraKeys: basis.unchangedExtraKeys,
        unavailablePackageAddonCount: basis.unavailablePackageAddonCount,
        expectedScopeRevision: basis.scopeRevision,
        expectedPricingRevision: basis.pricingRevision,
        expectedDayUpdatedAt: basis.day.revision,
        currentOffer: basis.offer
          ? { id: basis.offer.id, updatedAt: basis.offer.revision }
          : null,
        blockers: [
          ...(closed ? ["This event day is closed for quotation"] : []),
          ...new Set([
            ...(basis.packageServiceTimeBlocker
              ? [basis.packageServiceTimeBlocker]
              : []),
            ...items.flatMap((item) => item.blockers),
          ]),
        ],
        blockingMessages: classifyQuotationPreparationBlockers({
          closed,
          packageServiceTimeBlocker: basis.packageServiceTimeBlocker,
          items: preparedItems,
        }),
        items,
        draftNeedsRefresh: !!basis.draft && !basis.draftPricingBasis,
        draft: basis.draft
          ? {
              eventDayId,
              revision: draftRevision(
                basis.draft.id,
                basis.draft.revision_timestamp,
              ),
              reviewedAt: basis.draftPricingBasis
                ? (basis.draft.reviewed_at?.toISOString() ?? null)
                : null,
              revisionReason: basis.draft.revision_reason,
              items: draftRows.map(draftItem),
              adjustmentOrigins: basis.draftAdjustmentOrigins,
              adjustmentInputIds: basis.draftAdjustmentInputIds,
            }
          : null,
      };
    });
}
