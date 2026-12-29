import "../../styles/booking-requests/booking-flow-dialog.css";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useImperativeHandle,
  useLayoutEffect,
  type Ref,
} from "react";
import type { EventDayDecision } from "@event-management/contracts/inquiry-workflow";
import { getInquiryWorkflow } from "../../lib/data/booking-requests/inquiry-workflow";
import type {
  BookingQuotation,
  QuotationItemInput,
  QuotationPreparation,
  SaveQuotationDraftInput,
  SendQuotationInput,
} from "@event-management/contracts/quotations";
import {
  MAX_QUOTATION_ITEMS,
  quotationExtraAmountMatches,
  MAX_QUOTATION_DESCRIPTION_LENGTH,
  MAX_QUOTATION_REASON_LENGTH,
} from "@event-management/contracts/quotations";
import {
  Button,
  Dialog,
  FormField,
  Input,
  Textarea,
  Tabs,
} from "@event-management/ui";
import {
  getQuotationComparison,
  prepareQuotation,
  sendQuotation,
} from "../../lib/data/quotations/quotations";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";
import { QuoteLine } from "./QuoteLine";
import {
  groupedQuotationLines,
  isQuotationExtra,
  quotationExcessTime,
  quotationLineKey,
} from "./quotation-lines";
import { quotationLineSignature, saveComposerDay } from "./quotation-draft";
import {
  QuotationSendSummary,
  type QuotationSettings,
} from "./QuotationSendSummary";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";

export type QuotationDraftNavigation = {
  requestLeave: (proceed: () => void) => void;
};

import "../../styles/workspaces/organizer/booking-quotation-editor.css";

type Day = { id: string; date: string; status: string };

type State = {
  preparation: QuotationPreparation;
  items: QuotationItemInput[];
  baseline?: QuotationItemInput[];
  reason: string;
  pendingIds: string[];
  reviewed: boolean;
  dirty: boolean;
};

type Props = {
  navigationRef?: Ref<QuotationDraftNavigation>;
  onOpenPlanning?: (id: string) => void;
  onClose?: () => void;
  bookingId: string;
  organizerId: string;
  days: Day[];
  dayDecisions?: EventDayDecision[];
  referenceOffer: BookingQuotation | null;
  onSent: (quotation: BookingQuotation) => void;
  blockedReason?: string;
};

type DayIssue = {
  dayId: string;
  field: "arrangements" | "adjustments" | "reason";
  message: string;
};

type Adjustment = {
  type: "fee" | "discount";
  index?: number;
  name: string;
  amount: string;
};

function requiredBlockers(preparation: QuotationPreparation) {
  const repairable = preparation.items.filter(
    ({ item }) => isQuotationExtra(item) && item.fixedPriceMinor === null,
  );

  const priceMessage = (message: string) =>
    message.startsWith("Set a fixed price for ") ||
    message.endsWith(" is missing an excess rate");

  const repairableMessages = new Set(
    repairable.flatMap(({ blockers }) => blockers.filter(priceMessage)),
  );

  const hardMessages = new Set(
    preparation.items.flatMap((entry) =>
      repairable.includes(entry)
        ? entry.blockers.filter((message) => !priceMessage(message))
        : entry.blockers,
    ),
  );

  return preparation.blockers.filter(
    (message) => !repairableMessages.has(message) || hardMessages.has(message),
  );
}

function minor(value: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;

  const [whole, fraction = ""] = value.trim().split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));

  return Number.isSafeInteger(amount) ? amount : null;
}

function money(value: number | null) {
  return value == null ? "" : (value / 100).toFixed(2).replace(/\.00$/, "");
}

function total(items: QuotationItemInput[]) {
  return items.reduce(
    (sum, item) =>
      sum + (item.fixedPriceMinor ?? 0) * (item.type === "discount" ? -1 : 1),
    0,
  );
}

export function QuotationComposer({
  navigationRef,
  onClose,
  onOpenPlanning,
  bookingId,
  organizerId,
  days,
  dayDecisions,
  referenceOffer,
  onSent,
  blockedReason,
}: Props) {
  const lineId = useId();
  const [loadedDecisions, setLoadedDecisions] = useState<{
    decisions?: EventDayDecision[];
    error?: string;
  }>();
  const [decisionAttempt, setDecisionAttempt] = useState(0);

  const hasRequested = days.some(({ status }) => status === "requested");

  const decisions = dayDecisions ?? loadedDecisions?.decisions;
  const decisionsReady = !hasRequested || !!decisions;

  const undecided = days.filter(
    ({ id, status }) =>
      status === "requested" &&
      !decisions?.some(
        ({ eventDayId, confirmedAt, blockedReason }) =>
          eventDayId === id && confirmedAt && !blockedReason,
      ),
  );

  useEffect(() => {
    if (dayDecisions || !hasRequested) return;

    let active = true;
    getInquiryWorkflow(organizerId, bookingId).then(
      (workflow) => {
        if (active) setLoadedDecisions({ decisions: workflow.dayDecisions });
      },
      (cause: unknown) => {
        if (active)
          setLoadedDecisions({
            error:
              cause instanceof Error
                ? cause.message
                : "Could not check day decisions.",
          });
      },
    );

    return () => {
      active = false;
    };
  }, [organizerId, bookingId, dayDecisions, hasRequested, decisionAttempt]);

  const [states, setStates] = useState<Record<string, State>>({});
  const [selected, setSelected] = useState(days[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [issue, setIssue] = useState<DayIssue>();
  const arrangementsField = useRef<HTMLDivElement>(null);
  const adjustmentsField = useRef<HTMLDivElement>(null);
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const [adjustment, setAdjustment] = useState<Adjustment | null>(null);
  const extraFormId = useId();
  const [extraEditor, setExtraEditor] = useState<{
    item: QuotationItemInput;
    quantity: string;
    rate: string;
    error?: string;
  }>();
  const [settings, setSettings] = useState<QuotationSettings>({
    requiredPayment: referenceOffer
      ? referenceOffer.downPaymentMinor !== null
      : true,
    paymentType: referenceOffer ? "fixed" : "percentage",
    paymentValue: referenceOffer
      ? money(referenceOffer.downPaymentMinor)
      : "20",
    // Opting in and applying earlier money are decided for each send.
    autoConfirm: false,
    applyPrevious: false,
    // A required down payment needs a deadline.
    expiry: referenceOffer
      ? String(
          referenceOffer.expiryDays ??
            (referenceOffer.downPaymentMinor !== null ? 7 : ""),
        )
      : "7",
    terms: referenceOffer?.terms ?? "",
  });
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [savedTerms, setSavedTerms] = useState(referenceOffer?.terms ?? null);
  const { requiredPayment, paymentType, paymentValue, expiry, terms } =
    settings;
  const [loading, setLoading] = useState(true);
  const flight = useRef(false);
  const draftAttempts = useRef(new Map<string, SaveQuotationDraftInput>());
  const attempt = useRef<{ body: string; id: string } | null>(null);

  const [leave, setLeave] = useState<() => void>();
  const [undo, setUndo] = useState<{
    day: string;
    item: QuotationItemInput;
    index: number;
  }>();
  const undoButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (undo?.day === selected) undoButton.current?.focus();
  }, [undo, selected]);

  function requestLeave(proceed: () => void) {
    if (flight.current) return;

    if (
      settingsDirty ||
      (terms.trim() || null) !== savedTerms ||
      Object.values(states).some((day) => day.dirty)
    )
      setLeave(() => proceed);
    else proceed();
  }
  useImperativeHandle(navigationRef, () => ({ requestLeave }));
  useEffect(() => {
    let active = true;
    setLoading(true);
    setStates({});
    draftAttempts.current.clear();
    setError("");
    Promise.all(
      days.map(async (day) => {
        const [{ preparation }, comparison] = await Promise.all([
          prepareQuotation(bookingId, day.id, organizerId),
          getQuotationComparison(organizerId, bookingId, day.id),
        ]);

        if (
          preparation.bookingRequestId !== bookingId ||
          preparation.eventDayId !== day.id
        )
          throw new Error(
            "Quotation preparation does not match the event day.",
          );

        const previous = referenceOffer?.days.find(
          (s) => s.eventDayId === day.id,
        );

        const prepared = preparation.items.map(({ item }) => item);

        const previousItems = (
          comparison?.quotation?.items ?? previous?.items
        )?.map(({ amountMinor: _, ...item }) => item);

        const isAdjustment = ({ type }: QuotationItemInput) =>
          type === "fee" || type === "discount";

        const usePreviousAdjustments =
          preparation.agreedAmountMinor == null ||
          (referenceOffer?.status === "outdated" && !!previous);

        const unchangedExtras = new Set(preparation.unchangedExtraKeys);

        const previousExtras = new Map(
          previousItems
            ?.filter(isQuotationExtra)
            .map((item) => [quotationLineKey(item), item]),
        );

        let prefill = prepared;

        if (
          previousItems &&
          (usePreviousAdjustments || unchangedExtras.size > 0)
        ) {
          prefill = prepared.flatMap((item) => {
            if (isAdjustment(item)) return usePreviousAdjustments ? [] : [item];

            const key = quotationLineKey(item);

            if (!isQuotationExtra(item) || !unchangedExtras.has(key))
              return [item];

            const previousExtra = previousExtras.get(key);

            return previousExtra ? [previousExtra] : [];
          });

          if (usePreviousAdjustments)
            prefill.push(...previousItems.filter(isAdjustment));

          // Restored extras can have a different order from the catalog.
          const priorOrder = new Map(
            previousItems.map((item, index) => [quotationLineKey(item), index]),
          );

          if (
            unchangedExtras.size > 0 &&
            prefill.length === previousItems.length &&
            prefill.every((item) => priorOrder.has(quotationLineKey(item)))
          )
            prefill.sort(
              (left, right) =>
                priorOrder.get(quotationLineKey(left))! -
                priorOrder.get(quotationLineKey(right))!,
            );
        }

        const items = (preparation.draft?.items ?? prefill).map(
          (item, sortOrder) => ({ ...item, sortOrder }),
        );

        return [
          day.id,
          {
            preparation,
            items,
            baseline:
              previousItems ??
              (preparation.agreedAmountMinor != null ? prepared : undefined),
            reason: preparation.draft?.revisionReason ?? "",
            pendingIds:
              comparison?.reviews
                .filter((r) => r.status === "pending")
                .map((r) => r.id) ?? [],
            reviewed: !!preparation.draft?.reviewedAt,
            dirty: false,
          },
        ] as const;
      }),
    )
      .then((entries) => {
        if (active) {
          setStates(Object.fromEntries(entries));
          setSelected((current) =>
            entries.some(([id]) => id === current)
              ? current
              : (days[0]?.id ?? ""),
          );

          const saved = entries.find(
            ([, value]) => value.preparation.draft,
          )?.[1].preparation.draft;

          if (saved) {
            setSavedTerms(saved.terms);
            setSettings((settings) => ({
              ...settings,
              terms: saved.terms ?? "",
            }));
          }
        }
      })
      .catch((cause) => {
        if (active)
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to prepare quotation.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [bookingId, organizerId, JSON.stringify(days.map((day) => day.id))]);

  const state = states[selected];

  const blockers = days.flatMap(({ id, date }) => {
    const day = states[id];

    const reasons = [
      ...(day ? requiredBlockers(day.preparation) : []),
      ...(day && !day.items.length ? ["Add at least one item."] : []),
    ];

    return reasons.map((reason) => ({ date: bookingDate(date), reason }));
  });

  const prepared =
    !loading && days.length > 0 && days.every(({ id }) => states[id]);

  const canSend =
    prepared && decisionsReady && !undecided.length && !blockers.length;

  const previousPayment = referenceOffer?.payment;
  const received = previousPayment
    ? previousPayment.appliedCreditMinor +
      previousPayment.paidMinor +
      previousPayment.unappliedMinor
    : 0;

  const grandTotal = days.reduce(
    (sum, day) => sum + total(states[day.id]?.items ?? []),
    0,
  );

  function needsReason(day: State) {
    return (
      !!day.baseline &&
      (quotationLineSignature(day.items) !==
        quotationLineSignature(day.baseline) ||
        day.pendingIds.length > 0)
    );
  }

  const changed = state && needsReason(state);

  useLayoutEffect(() => {
    if (!issue || issue.dayId !== selected) return;

    const fields = {
      arrangements: arrangementsField,
      adjustments: adjustmentsField,
      reason: reasonField,
    };

    fields[issue.field].current?.focus();
  }, [issue, selected]);

  function validate(dayId: string, reviewed: boolean): DayIssue | undefined {
    const day = states[dayId];

    const invalid = day.items.find(
      (item) => !item.name.trim() || item.fixedPriceMinor == null,
    );

    if (invalid) {
      return {
        dayId,
        field:
          invalid.type === "fee" || invalid.type === "discount"
            ? "adjustments"
            : "arrangements",
        message:
          isQuotationExtra(invalid) && invalid.unitPriceMinor == null
            ? `Set a rate for ${invalid.name}, or remove it.`
            : invalid.name.trim()
              ? `Set a price for ${invalid.name} before continuing.`
              : "Enter a name and price for every charge.",
      };
    }

    if (total(day.items) < 0)
      return {
        dayId,
        field: "adjustments",
        message: "Discounts cannot exceed this day's charges.",
      };

    if (reviewed && needsReason(day) && !day.reason.trim())
      return {
        dayId,
        field: "reason",
        message: "Enter a reason for this day's changes.",
      };
  }

  function update(patch: Partial<State>) {
    setStates((old) => ({
      ...old,
      [selected]: { ...old[selected], ...patch, dirty: true, reviewed: false },
    }));
    setError("");
    setIssue(undefined);
  }

  async function persist(reviewed: boolean) {
    if (blockedReason || flight.current || !prepared) return;

    if (reviewed && !canSend) return;

    const draftTerms = terms.trim() || null;

    const toSave = days.filter(({ id }) => {
      const day = states[id];

      return day.dirty || !day.preparation.draft || (reviewed && !day.reviewed);
    });

    if (!reviewed && !toSave.length && draftTerms !== savedTerms)
      toSave.push(days[0]);

    setError("");
    setIssue(undefined);

    for (const { id } of reviewed ? days : toSave) {
      const invalid = validate(id, reviewed);

      if (invalid) {
        setSelected(id);
        setIssue(invalid);

        return;
      }
    }

    const parsed = minor(paymentValue);

    if (
      reviewed &&
      requiredPayment &&
      (parsed == null ||
        parsed <= 0 ||
        due <= 0 ||
        (paymentType === "percentage" && parsed > 10000) ||
        (paymentType === "fixed" && parsed > grandTotal))
    ) {
      setError(
        "Enter a down payment greater than zero and no more than the quotation total.",
      );

      return;
    }

    const next = { ...states };
    flight.current = true;
    setBusy(true);

    try {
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
              terms: draftTerms,
              revisionReason: day.reason.trim() || null,
              items: day.items.map((item, sortOrder) => ({
                ...item,
                sortOrder,
              })),
              reviewed,
            },
            draftAttempts.current,
          );

          next[id] = {
            ...day,
            preparation: { ...p, draft },
            items: draft.items,
            reviewed: !!draft.reviewedAt,
            dirty: false,
          };
          const savedDay = next[id];
          setStates((old) => ({ ...old, [id]: savedDay }));
          setSavedTerms(draft.terms);
          setUndo((old) => (old?.day === id ? undefined : old));
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : "Try again.";
          setSelected(id);
          setIssue({
            dayId: id,
            field: "arrangements",
            message: `Could not save ${bookingDate(date)}. ${message}`,
          });

          return;
        }
      }

      if (!reviewed) return;

      const body: Omit<SendQuotationInput, "requestId"> = {
        days: days.map(({ id }) => ({
          eventDayId: id,
          expectedDraftRevision: next[id].preparation.draft!.revision,
          expectedPendingReviewIds: next[id].pendingIds,
        })),
        terms: draftTerms,
        expiryDays:
          expiry === "" ? null : (Number(expiry) as 1 | 3 | 7 | 14 | 21),
        downPayment: requiredPayment
          ? { type: paymentType, value: parsed! / 100 }
          : null,
        ...(requiredPayment && settings.autoConfirm && { autoConfirm: true }),
        ...(settings.applyPrevious &&
          received > 0 && { previousPaymentMinor: received }),
      };

      const serialized = JSON.stringify(body);

      if (attempt.current?.body !== serialized)
        attempt.current = { body: serialized, id: crypto.randomUUID() };

      const { quotation } = await sendQuotation(
        bookingId,
        { ...body, requestId: attempt.current.id },
        organizerId,
      );
      onSent(quotation);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to send quotation.",
      );
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }

  function editExtra(item: QuotationItemInput) {
    setExtraEditor({
      item,
      quantity: String(item.quantity ?? 1),
      rate: money(item.unitPriceMinor ?? null),
    });
  }

  function saveExtra() {
    if (!extraEditor || !state) return;

    const quantity = Number(extraEditor.quantity);
    const unitPriceMinor = minor(extraEditor.rate);
    const fixedPriceMinor =
      unitPriceMinor === null ? null : quantity * unitPriceMinor;

    if (
      !/^\d+$/.test(extraEditor.quantity.trim()) ||
      fixedPriceMinor === null ||
      !Number.isSafeInteger(fixedPriceMinor) ||
      !quotationExtraAmountMatches(quantity, unitPriceMinor, fixedPriceMinor)
    ) {
      setExtraEditor({
        ...extraEditor,
        error:
          "Enter a whole quantity above zero and a valid rate with up to two decimal places.",
      });

      return;
    }

    update({
      items: state.items.map((item) =>
        item.id === extraEditor.item.id
          ? { ...item, quantity, unitPriceMinor, fixedPriceMinor }
          : item,
      ),
    });
    setExtraEditor(undefined);
  }

  function removeItem(item: QuotationItemInput) {
    if (!state) return;

    const index = state.items.findIndex(({ id }) => id === item.id);

    setUndo({ day: selected, item, index });
    update({ items: state.items.filter(({ id }) => id !== item.id) });
  }

  function restoreItem(item: QuotationItemInput, index: number) {
    if (!state) return;

    const key = quotationLineKey(item);

    if (state.items.some((line) => quotationLineKey(line) === key)) return;

    const items = [...state.items];
    items.splice(index, 0, item);
    update({ items });

    if (undo?.day === selected && quotationLineKey(undo.item) === key)
      setUndo(undefined);
  }

  function saveAdjustment() {
    if (!adjustment || !state) return;

    const value = minor(adjustment.amount);

    if (!adjustment.name.trim() || value == null || value <= 0) {
      setError(
        "Enter a name and a valid amount with up to two decimal places.",
      );

      return;
    }

    const item = {
      id: crypto.randomUUID(),
      type: adjustment.type,
      packageId: null,
      venueId: null,
      serviceId: null,
      name: adjustment.name.trim(),
      description: null,
      fixedPriceMinor: value,
      totalHours: null,
      sortOrder: state.items.length,
    } as QuotationItemInput;

    const items =
      adjustment.index == null
        ? [...state.items, item]
        : state.items.map((old, i) =>
            i === adjustment.index
              ? { ...item, id: old.id, sortOrder: old.sortOrder }
              : old,
          );

    if (total(items) < 0) {
      setError("Discounts cannot exceed this day's charges.");

      return;
    }

    update({ items });
    setAdjustment(null);
  }

  const number = days.findIndex((d) => d.id === selected) + 1;

  const fees =
    state?.items.filter((i) => i.type === "fee" || i.type === "discount") ?? [];

  const visibleKeys = new Set(state?.items.map(quotationLineKey));

  const availableExtras =
    state?.preparation.items.filter(
      ({ item }) =>
        isQuotationExtra(item) && !visibleKeys.has(quotationLineKey(item)),
    ) ?? [];

  const unpricedMinutes = state?.preparation.unpricedVenueExcessMinutes ?? 0;
  const unavailableAddons =
    state?.preparation.unavailablePackageAddonCount ?? 0;

  const venueName = state?.preparation.items.find(
    ({ item }) => item.type === "venue",
  )?.item.name;

  const nonExtraCount =
    state?.items.filter((item) => !isQuotationExtra(item)).length ?? 0;

  const value = minor(paymentValue) ?? 0;
  const due =
    paymentType === "fixed"
      ? value
      : Number((BigInt(grandTotal) * BigInt(value) + 5000n) / 10000n);

  const add = (type: Adjustment["type"]) => {
    setError("");
    setAdjustment({ type, name: "", amount: "" });
  };

  return (
    <section
      className="bq quotation-composer"
      aria-label="Booking quotation editor"
    >
      <div className="booking-summary-layout quotation-composer-layout">
        <div className="quotation-composer-days">
          <header className="bq-row">
            <h2>
              {referenceOffer?.status === "outdated"
                ? "Prepare new version"
                : referenceOffer
                  ? "Revise quotation"
                  : "Prepare quotation"}
            </h2>
          </header>
          {referenceOffer?.responseMessage && (
            <p className="bq-note">
              Customer’s message · {referenceOffer.responseMessage}
            </p>
          )}
          {loading && <p role="status">Preparing quotation…</p>}
          {!decisionsReady &&
            (loadedDecisions?.error ? (
              <div role="alert">
                <p>{loadedDecisions.error}</p>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setLoadedDecisions(undefined);
                    setDecisionAttempt((value) => value + 1);
                  }}
                >
                  Retry
                </Button>
              </div>
            ) : (
              <p role="status">Checking day decisions…</p>
            ))}
          {decisionsReady && undecided.length > 0 && (
            <ul
              className="quotation-day-blockers"
              aria-label="Day decisions needed"
            >
              {undecided.map(({ id, date }) => (
                <li key={id}>
                  Decide on{" "}
                  {new Date(date).toLocaleDateString("en-PH", {
                    month: "short",
                    day: "numeric",
                    timeZone: "UTC",
                  })}{" "}
                  before sending.
                  {onOpenPlanning && (
                    <Button
                      variant="link"
                      onClick={() => requestLeave(() => onOpenPlanning(id))}
                    >
                      Open Planning
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {state && (
            <>
              <Tabs
                className="bq-tabs"
                aria-label="Event days"
                items={days.map((day, i) => ({
                  value: day.id,
                  disabled: busy,
                  label: (
                    <div>
                      Day {i + 1}
                      <small>{bookingDate(day.date)}</small>
                    </div>
                  ),
                }))}
                active={selected}
                onChange={(id) => {
                  setError("");
                  setIssue(undefined);
                  setSelected(id);
                }}
              />
              {state.preparation.agreedAmountMinor != null && (
                <div className="quotation-agreed-price">
                  <strong>
                    Scheduled · agreed{" "}
                    {formatQuotationMoney(state.preparation.agreedAmountMinor)}
                  </strong>
                  {state.preparation.agreedAmountMinor !==
                    total(state.items) && (
                    <span>
                      {formatQuotationMoney(
                        state.preparation.agreedAmountMinor,
                      )}{" "}
                      → {formatQuotationMoney(total(state.items))}
                    </span>
                  )}
                </div>
              )}
              <div ref={arrangementsField} tabIndex={-1}>
                <small>From the event day</small>
                {issue?.field === "arrangements" && (
                  <p role="alert">{issue.message}</p>
                )}
                {groupedQuotationLines(
                  state.items.filter(
                    (item) => item.type !== "fee" && item.type !== "discount",
                  ),
                ).map(({ item, indented }) => (
                  <QuoteLine
                    key={item.id}
                    item={item}
                    amount={item.fixedPriceMinor}
                    indented={indented}
                  >
                    {isQuotationExtra(item) && (
                      <div className="bq-tools">
                        <Button
                          variant={
                            item.unitPriceMinor == null ? "secondary" : "plain"
                          }
                          size={item.unitPriceMinor == null ? "small" : "icon"}
                          disabled={busy}
                          icon={
                            item.unitPriceMinor == null ? undefined : "edit"
                          }
                          aria-label={`Edit ${item.name}`}
                          onClick={() => editExtra(item)}
                        >
                          {item.unitPriceMinor == null ? "Set rate" : undefined}
                        </Button>
                        <Button
                          variant="plain"
                          size="icon"
                          disabled={busy}
                          icon="trash"
                          aria-label={`Remove ${item.name}`}
                          onClick={() => removeItem(item)}
                        />
                      </div>
                    )}
                  </QuoteLine>
                ))}
                {unpricedMinutes > 0 && (
                  <p className="quotation-time-notice">
                    {quotationExcessTime(unpricedMinutes)} extra at{" "}
                    {venueName ?? "the venue"}. This venue has no overtime rate,
                    so nothing was added.
                  </p>
                )}
                {unavailableAddons > 0 && (
                  <p className="quotation-time-notice">
                    {unavailableAddons === 1
                      ? "1 selected add-on is no longer available in this package."
                      : `${unavailableAddons} selected add-ons are no longer available in this package.`}
                  </p>
                )}
                {availableExtras.length > 0 && (
                  <div>
                    <small>Available extras</small>
                    {availableExtras.map(({ item }) => (
                      <div className="bq-row" key={quotationLineKey(item)}>
                        <span>{item.name}</span>
                        <Button
                          variant="secondary"
                          size="small"
                          disabled={busy}
                          aria-label={`Add back ${item.name}`}
                          onClick={() => {
                            arrangementsField.current?.focus();
                            restoreItem(item, state.items.length);
                          }}
                        >
                          Add back
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
                {requiredBlockers(state.preparation).map((text) => (
                  <p key={text}>{text}</p>
                ))}
                {!state.preparation.items.length && (
                  <p>No package, venue or service selected.</p>
                )}
                {onOpenPlanning && (
                  <Button
                    variant="link"
                    onClick={() => requestLeave(() => onOpenPlanning(selected))}
                  >
                    View planning
                  </Button>
                )}
              </div>
              <div ref={adjustmentsField} tabIndex={-1}>
                <div className="bq-row">
                  <b>Fees &amp; discounts</b>
                  <div className="quotation-fee-actions">
                    <Button
                      variant="secondary"
                      disabled={busy || nonExtraCount >= MAX_QUOTATION_ITEMS}
                      icon="plus"
                      aria-label="Add fee"
                      title="Add fee"
                      onClick={() => add("fee")}
                    >
                      Fee
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy || nonExtraCount >= MAX_QUOTATION_ITEMS}
                      icon="minus"
                      aria-label="Add discount"
                      title="Add discount"
                      onClick={() => add("discount")}
                    >
                      Discount
                    </Button>
                  </div>
                </div>
                {issue?.field === "adjustments" && (
                  <p role="alert">{issue.message}</p>
                )}
                {!fees.length && <p>No fees or discounts for this day.</p>}
                {state.items.map((item, index) =>
                  item.type !== "fee" && item.type !== "discount" ? null : (
                    <QuoteLine
                      key={item.id}
                      item={item}
                      amount={item.fixedPriceMinor}
                    >
                      <div className="bq-tools">
                        <Button
                          variant="plain"
                          size="icon"
                          disabled={busy}
                          icon="edit"
                          aria-label={"Edit " + item.name}
                          onClick={() => {
                            setError("");
                            setAdjustment({
                              index,
                              name: item.name,
                              type: item.type as Adjustment["type"],
                              amount: money(item.fixedPriceMinor),
                            });
                          }}
                        />
                        <Button
                          variant="plain"
                          size="icon"
                          disabled={busy}
                          icon="trash"
                          aria-label={"Delete " + item.name}
                          onClick={() => removeItem(item)}
                        />
                      </div>
                    </QuoteLine>
                  ),
                )}
              </div>
              {undo?.day === selected && (
                <div className="bq-row">
                  <span role="status">{undo.item.name} removed</span>
                  <Button
                    ref={undoButton}
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      (isQuotationExtra(undo.item)
                        ? arrangementsField
                        : adjustmentsField
                      ).current?.focus();
                      restoreItem(undo.item, undo.index);
                    }}
                  >
                    Undo
                  </Button>
                </div>
              )}
              {changed && (
                <FormField
                  label="Reason for this day’s revision"
                  error={
                    issue?.field === "reason" && (
                      <span role="alert">{issue.message}</span>
                    )
                  }
                >
                  {(field) => (
                    <Textarea
                      {...field}
                      ref={reasonField}
                      disabled={busy}
                      maxLength={MAX_QUOTATION_REASON_LENGTH}
                      value={state.reason}
                      onChange={(e) => update({ reason: e.target.value })}
                    />
                  )}
                </FormField>
              )}
              <div className="bq-bill" aria-live="polite">
                <div className="bq-row">
                  Day {number} subtotal
                  <b>{formatQuotationMoney(total(state.items))}</b>
                </div>
              </div>
            </>
          )}
          {state && (
            <FormField label="Terms">
              {(field) => (
                <Textarea
                  {...field}
                  rows={3}
                  maxLength={MAX_QUOTATION_DESCRIPTION_LENGTH}
                  disabled={busy}
                  value={terms}
                  onChange={(event) => {
                    const terms = event.target.value;
                    setSettings((previous) => ({ ...previous, terms }));
                  }}
                />
              )}
            </FormField>
          )}
          {error && !adjustment && <p role="alert">{error}</p>}
          {onClose && (
            <Button variant="secondary" onClick={() => requestLeave(onClose)}>
              Back to sent quotation
            </Button>
          )}
        </div>
        <div className="quotation-composer-side">
          <QuotationSendSummary
            settings={settings}
            dayCount={days.length}
            total={grandTotal}
            due={due}
            received={received}
            busy={busy}
            blockers={[
              ...undecided.map(({ id, date }) => ({
                date: bookingDate(date),
                reason:
                  decisions?.find(({ eventDayId }) => eventDayId === id)
                    ?.blockedReason ?? "Confirm this day in Planning.",
              })),
              ...blockers,
            ]}
            onChange={(patch) => {
              setSettings((previous) => ({ ...previous, ...patch }));
              setSettingsDirty(true);
            }}
          />
          <div className="quotation-composer-actions">
            {blockedReason && <p id={lineId}>{blockedReason}</p>}
            <strong className="quotation-composer-mobile-total">
              {formatQuotationMoney(grandTotal)}
            </strong>
            <Button
              variant="secondary"
              disabled={busy || !prepared || !!blockedReason}
              aria-describedby={blockedReason ? lineId : undefined}
              onClick={() => void persist(false)}
            >
              Save draft
            </Button>
            <Button
              pending={busy}
              disabled={!canSend || !!blockedReason}
              aria-describedby={blockedReason ? lineId : undefined}
              onClick={() => void persist(true)}
            >
              Send quotation
            </Button>
          </div>
        </div>
      </div>
      {leave && (
        <Dialog
          className="booking-flow-dialog"
          title="Discard unsaved edits?"
          onClose={() => setLeave(undefined)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setLeave(undefined)}>
                Stay
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setLeave(undefined);
                  leave();
                }}
              >
                Discard edits
              </Button>
            </>
          }
        >
          Saved pricing will stay in the draft.
        </Dialog>
      )}
      {extraEditor && (
        <Dialog
          className="booking-flow-dialog"
          title={`Edit ${extraEditor.item.name}`}
          onClose={() => setExtraEditor(undefined)}
          actions={
            <>
              <Button
                variant="secondary"
                onClick={() => setExtraEditor(undefined)}
              >
                Cancel
              </Button>
              <Button type="submit" form={extraFormId}>
                Save
              </Button>
            </>
          }
        >
          <form
            className="booking-quote-form"
            id={extraFormId}
            onSubmit={(event) => {
              event.preventDefault();
              saveExtra();
            }}
          >
            <FormField label="Quantity">
              {(field) => (
                <Input
                  {...field}
                  inputMode="numeric"
                  value={extraEditor.quantity}
                  onChange={(event) =>
                    setExtraEditor({
                      ...extraEditor,
                      quantity: event.target.value,
                      error: undefined,
                    })
                  }
                />
              )}
            </FormField>
            <FormField label="Rate (₱)">
              {(field) => (
                <Input
                  {...field}
                  inputMode="decimal"
                  value={extraEditor.rate}
                  onChange={(event) =>
                    setExtraEditor({
                      ...extraEditor,
                      rate: event.target.value,
                      error: undefined,
                    })
                  }
                />
              )}
            </FormField>
            {extraEditor.error && <p role="alert">{extraEditor.error}</p>}
          </form>
        </Dialog>
      )}
      {adjustment && (
        <Dialog
          className="booking-flow-dialog"
          title={`${adjustment.index == null ? "Add" : "Edit"} ${adjustment.type}`}
          onClose={() => {
            setAdjustment(null);
            setError("");
          }}
          actions={
            <>
              <Button variant="secondary" onClick={() => setAdjustment(null)}>
                Cancel
              </Button>
              <Button onClick={saveAdjustment}>Save</Button>
            </>
          }
        >
          <div className="booking-quote-form">
            <label>
              Name
              <Input
                value={adjustment.name}
                onChange={(e) =>
                  setAdjustment({ ...adjustment, name: e.target.value })
                }
              />
            </label>
            <label>
              Amount (₱)
              <Input
                inputMode="decimal"
                value={adjustment.amount}
                onChange={(e) =>
                  setAdjustment({ ...adjustment, amount: e.target.value })
                }
              />
            </label>
            {error && <p role="alert">{error}</p>}
          </div>
        </Dialog>
      )}
    </section>
  );
}
