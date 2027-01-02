import type {
  QuotationDraft,
  QuotationItemInput,
  QuotationPreparation,
  SaveQuotationDraftInput,
  SendQuotationInput,
} from "@event-management/contracts/quotations";
import {
  prepareQuotation,
  saveQuotationDraft,
  sendQuotation,
} from "../../data/quotations/quotations";
import { ApiError } from "../../http/request";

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

function matchesDraft(
  draft: QuotationDraft,
  input: SaveQuotationDraftInput,
  draftNeedsRefresh = false,
) {
  return (
    (draftNeedsRefresh || !!draft.reviewedAt === input.reviewed) &&
    draft.revisionReason === input.revisionReason &&
    quotationLineSignature(draft.items) === quotationLineSignature(input.items) &&
    (!draft.adjustmentInputIds ||
      draft.items.every((item, index) => {
        if (item.type !== "fee" && item.type !== "discount") return true;

        const inputId = input.items[index].id;

        return (
          item.id === inputId || draft.adjustmentInputIds?.[item.id] === inputId
        );
      }))
  );
}

function recoverDraftAttempt(
  { eventDayId, draft, draftNeedsRefresh }: QuotationPreparation,
  attempts: ReadonlyMap<string, SaveQuotationDraftInput>,
) {
  const attempt = attempts.get(eventDayId);

  if (!attempt || !draft || draft.revision === attempt.expectedDraftRevision)
    return;

  // Stale preparation hides reviewedAt even if the draft was saved during Send.
  const exact = matchesDraft(draft, attempt, draftNeedsRefresh);

  const attemptedById = new Map(attempt.items.map((item) => [item.id, item]));

  const adjustments = draft.items.flatMap((saved, index) => {
    if (saved.type !== "fee" && saved.type !== "discount") return [];

    const inputId = draft.adjustmentInputIds?.[saved.id];
    const item = exact
      ? attempt.items[index]
      : inputId && attemptedById.get(inputId);

    return item && item.type === saved.type ? [{ savedId: saved.id, item }] : [];
  });

  return { exact, adjustments };
}

export type RecoveredDraftAttempt = ReturnType<typeof recoverDraftAttempt>;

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

async function saveComposerDay(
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

  try {
    const { draft } = await saveQuotationDraft(bookingId, input, organizerId);
    attempts.delete(dayId);

    return draft;
  } catch (cause) {
    // A 409 rejects the write before saving. Keep any earlier uncertain write.
    if (!(cause instanceof ApiError && cause.status === 409))
      attempts.set(dayId, input);

    throw cause;
  }
}

type QuotationWorkflowDay = {
  preparation: QuotationPreparation;
  items: QuotationItemInput[];
  initialItems: QuotationItemInput[];
  reason: string;
  pendingIds: string[];
  reviewed: boolean;
  dirty: boolean;
};

type Day = { id: string; date: string };

type SendOptions = Omit<SendQuotationInput, "requestId" | "days">;

type SendAttempt = { body: string; id: string } | null;

export function selectQuotationDays<T extends Day>(
  days: T[],
  states: Record<string, QuotationWorkflowDay>,
  reviewed: boolean,
) {
  const toSave = days.filter(({ id }) => {
    const day = states[id];

    return day.dirty || !day.preparation.draft || (reviewed && !day.reviewed);
  });

  return { toSave, toValidate: reviewed ? days : toSave };
}

export function createQuotationDraftWorkflow() {
  const draftAttempts = new Map<string, SaveQuotationDraftInput>();
  let sendAttempt: SendAttempt = null;

  async function persist<T extends QuotationWorkflowDay>({
    bookingId,
    organizerId,
    days,
    toSave,
    states,
    sendOptions,
    onDaySaved,
  }: {
    bookingId: string;
    organizerId: string;
    days: Day[];
    toSave: Day[];
    states: Record<string, T>;
    sendOptions: SendOptions | null;
    onDaySaved: (id: string, day: T) => void;
  }) {
    const next = { ...states };

    for (const { id, date } of toSave) {
      const day = next[id];
      const p = day.preparation;

      try {
        const draft = await saveComposerDay(
          bookingId,
          organizerId,
          {
            eventDayId: id,
            expectedScopeRevision: p.expectedScopeRevision,
            expectedPricingRevision: p.expectedPricingRevision,
            expectedDayUpdatedAt: p.expectedDayUpdatedAt,
            currentOffer: p.currentOffer,
            expectedDraftRevision: p.draft?.revision ?? null,
            revisionReason: day.reason.trim() || null,
            items: day.items.map((item, sortOrder) => ({ ...item, sortOrder })),
            reviewed: sendOptions !== null,
          },
          draftAttempts,
        );

        const savedDay = {
          ...day,
          preparation: { ...p, draft },
          items: draft.items,
          initialItems: draft.items,
          reviewed: !!draft.reviewedAt,
          dirty: false,
        };
        next[id] = savedDay;
        onDaySaved(id, savedDay);
      } catch (cause) {
        return { failedDay: { id, date, cause } } as const;
      }
    }

    if (!sendOptions) return null;

    const body: Omit<SendQuotationInput, "requestId"> = {
      days: days.map(({ id }) => ({
        eventDayId: id,
        expectedDraftRevision: next[id].preparation.draft!.revision,
        expectedPendingReviewIds: next[id].pendingIds,
      })),
      ...sendOptions,
    };

    const serialized = JSON.stringify(body);

    if (sendAttempt?.body !== serialized)
      sendAttempt = { body: serialized, id: crypto.randomUUID() };

    const { quotation } = await sendQuotation(
      bookingId,
      { ...body, requestId: sendAttempt.id },
      organizerId,
    );

    return { quotation };
  }

  return {
    persist,
    recoverDraftAttempt: (preparation: QuotationPreparation) =>
      recoverDraftAttempt(preparation, draftAttempts),
    clearDraftAttempts: () => draftAttempts.clear(),
    clearDraftAttempt: (dayId: string) => draftAttempts.delete(dayId),
  };
}
