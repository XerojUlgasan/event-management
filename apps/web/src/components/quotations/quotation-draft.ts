import type {
  QuotationDraft,
  QuotationItemInput,
  QuotationPreparation,
  SaveQuotationDraftInput,
} from "@event-management/contracts/quotations";
import {
  prepareQuotation,
  saveQuotationDraft,
} from "../../lib/data/quotations/quotations";

export function quotationLineSignature(items: QuotationItemInput[]) {
  return JSON.stringify(
    items.map((item) => [
      item.type,
      item.name,
      item.packageId,
      item.venueId,
      item.serviceId,
      item.description,
      item.fixedPriceMinor,
      item.part ??
        (item.packageId || item.venueId || item.serviceId ? "base" : null),
      item.addonId ?? null,
      item.quantity ?? 1,
      item.unitPriceMinor ?? item.fixedPriceMinor,
      item.totalHours,
      item.sortOrder,
    ]),
  );
}

function matchesDraft(draft: QuotationDraft, input: SaveQuotationDraftInput) {
  return (
    !!draft.reviewedAt === input.reviewed &&
    draft.terms === input.terms &&
    draft.revisionReason === input.revisionReason &&
    quotationLineSignature(draft.items) === quotationLineSignature(input.items)
  );
}

function matchesPreparation(
  fresh: QuotationPreparation,
  input: SaveQuotationDraftInput,
) {
  return (
    fresh.expectedDayUpdatedAt === input.expectedDayUpdatedAt &&
    fresh.expectedScopeRevision === input.expectedScopeRevision &&
    fresh.expectedPricingRevision === input.expectedPricingRevision &&
    fresh.currentOffer?.id === input.currentOffer?.id &&
    fresh.currentOffer?.updatedAt === input.currentOffer?.updatedAt
  );
}

export async function saveComposerDay(
  bookingId: string,
  organizerId: string,
  input: SaveQuotationDraftInput,
  attempts: Map<string, SaveQuotationDraftInput>,
) {
  const dayId = input.eventDayId;
  const previous = attempts.get(dayId);

  // The draft POST has no request ID. A response can be lost after the write.
  // Reuse that write only when both the booking basis and saved content match.
  if (previous) {
    const { preparation } = await prepareQuotation(
      bookingId,
      dayId,
      organizerId,
    );
    const { draft } = preparation;

    if (
      preparation.bookingRequestId === bookingId &&
      preparation.eventDayId === dayId &&
      draft &&
      matchesPreparation(preparation, input) &&
      matchesDraft(draft, previous)
    ) {
      if (matchesDraft(draft, input)) {
        attempts.delete(dayId);

        return draft;
      }

      input = { ...input, expectedDraftRevision: draft.revision };
    }
  }

  attempts.set(dayId, input);
  const { draft } = await saveQuotationDraft(bookingId, input, organizerId);
  attempts.delete(dayId);

  return draft;
}
