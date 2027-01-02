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
import type {
  EventDayDecision,
  InquiryWorkflow,
} from "@event-management/contracts/inquiry-workflow";
import { getInquiryWorkflow } from "../../lib/data/booking-requests/inquiry-workflow";
import { ApiError } from "../../lib/http/request";
import type {
  BookingQuotation,
  QuotationItemInput,
  QuotationPreparation,
} from "@event-management/contracts/quotations";
import {
  MAX_QUOTATION_ITEMS,
  quotationExtraAmountMatches,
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
} from "../../lib/data/quotations/quotations";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";
import { QuoteLine } from "./QuoteLine";
import {
  groupedQuotationLines,
  isEditableQuotationExtra,
  isQuotationExtra,
  quotationExcessTime,
  quotationLineKey,
} from "./quotation-lines";
import {
  createQuotationDraftWorkflow,
  quotationLineSignature,
  selectQuotationDays,
} from "../../lib/services/quotations/quotation-draft";
import {
  refreshQuotationDay,
  resolveQuotationDayAdjustmentConflict,
} from "./quotation-day-refresh";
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

function activeQuotationDays(workflow: InquiryWorkflow) {
  if (workflow.terminalState && workflow.terminalState !== "confirmed")
    return [];

  return workflow.days.filter(
    ({ status }) => status === "requested" || status === "scheduled",
  );
}

function sameDayList(current: Day[], latest: Day[]) {
  return (
    current.length === latest.length &&
    current.every(({ id }) => latest.some((day) => day.id === id))
  );
}

type State = {
  preparation: QuotationPreparation;
  items: QuotationItemInput[];
  initialItems: QuotationItemInput[];
  conflicts?: ReturnType<typeof refreshQuotationDay>["conflicts"];
  baseline?: QuotationItemInput[];
  reason: string;
  pendingIds: string[];
  reviewed: boolean;
  needsRefresh?: boolean;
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
  if (preparation.blockingMessages !== undefined)
    return preparation.blockingMessages;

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

async function loadQuotationDay(
  bookingId: string,
  organizerId: string,
  dayId: string,
  referenceOffer: BookingQuotation | null,
) {
  const [{ preparation }, comparison] = await Promise.all([
    prepareQuotation(bookingId, dayId, organizerId),
    getQuotationComparison(organizerId, bookingId, dayId),
  ]);

  if (
    preparation.bookingRequestId !== bookingId ||
    preparation.eventDayId !== dayId
  )
    throw new Error("Quotation preparation does not match the event day.");

  const previous = referenceOffer?.days.find((s) => s.eventDayId === dayId);

  const prepared = preparation.items.map(({ item }) => item);

  const previousItems = (comparison?.quotation?.items ?? previous?.items)?.map(
    ({ amountMinor: _, ...item }) => item,
  );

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

  if (previousItems && (usePreviousAdjustments || unchangedExtras.size > 0)) {
    prefill = prepared.flatMap((item) => {
      if (isAdjustment(item)) return usePreviousAdjustments ? [] : [item];

      const key = quotationLineKey(item);

      if (!isQuotationExtra(item) || !unchangedExtras.has(key)) return [item];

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

  return {
    prefill,
    state: {
      preparation,
      items,
      initialItems: items,
      baseline:
        previousItems ??
        (preparation.agreedAmountMinor != null ? prepared : undefined),
      reason: preparation.draft?.revisionReason ?? "",
      pendingIds:
        comparison?.reviews
          .filter((review) => review.status === "pending")
          .map((review) => review.id) ?? [],
      reviewed: !!preparation.draft?.reviewedAt,
      needsRefresh: preparation.draftNeedsRefresh,
      dirty: false,
    } satisfies State,
  };
}

export function QuotationComposer({
  navigationRef,
  onClose,
  onOpenPlanning,
  bookingId,
  organizerId,
  days: bookingDays,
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
  // Background Planning updates can arrive during or after draft recovery.
  // Keep this composer on its prepared day list until an explicit reload.
  const [initialDays] = useState(bookingDays);
  const [dayListChanged, setDayListChanged] = useState(false);
  const [reloadedScope, setReloadedScope] =
    useState<Pick<InquiryWorkflow, "days" | "dayDecisions">>();
  const [refreshedDays, setRefreshedDays] = useState<
    Record<string, { day: Day; decision: EventDayDecision | null }>
  >({});

  const days = (reloadedScope?.days ?? initialDays).map(
    (day) => refreshedDays[day.id]?.day ?? day,
  );

  const hasRequested = days.some(({ status }) => status === "requested");

  const originalDecisions =
    reloadedScope?.dayDecisions ?? dayDecisions ?? loadedDecisions?.decisions;

  const decisions = originalDecisions && [
    ...originalDecisions.filter(({ eventDayId }) => !refreshedDays[eventDayId]),
    ...Object.values(refreshedDays).flatMap(({ decision }) =>
      decision ? [decision] : [],
    ),
  ];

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
    if (reloadedScope || dayDecisions || !hasRequested) return;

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
  }, [
    organizerId,
    bookingId,
    reloadedScope,
    dayDecisions,
    hasRequested,
    decisionAttempt,
  ]);

  const [states, setStates] = useState<Record<string, State>>({});
  const [selected, setSelected] = useState(days[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [issue, setIssue] = useState<DayIssue>();
  const reviewLatestButton = useRef<HTMLButtonElement>(null);
  const reloadedNotice = useRef<HTMLParagraphElement>(null);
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
  });
  const [settingsDirty, setSettingsDirty] = useState(false);
  const { requiredPayment, paymentType, paymentValue, expiry } = settings;
  const [loading, setLoading] = useState(true);
  const flight = useRef(false);
  const [draftWorkflow] = useState(createQuotationDraftWorkflow);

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

    if (settingsDirty || Object.values(states).some((day) => day.dirty))
      setLeave(() => proceed);
    else proceed();
  }
  useImperativeHandle(navigationRef, () => ({ requestLeave }));
  useEffect(() => {
    let active = true;
    setLoading(true);
    setStates({});
    setReloadedScope(undefined);
    setDayListChanged(false);
    setRefreshedDays({});
    draftWorkflow.clearDraftAttempts();
    setError("");
    Promise.all(
      initialDays.map(
        async ({ id }) =>
          [
            id,
            (await loadQuotationDay(bookingId, organizerId, id, referenceOffer))
              .state,
          ] as const,
      ),
    )
      .then((entries) => {
        if (active) {
          setStates(Object.fromEntries(entries));
          setSelected((current) =>
            entries.some(([id]) => id === current)
              ? current
              : (initialDays[0]?.id ?? ""),
          );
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
  }, [bookingId, organizerId, draftWorkflow, initialDays]);

  const state = states[selected];

  const staleDayId = state?.needsRefresh
    ? selected
    : days.find(({ id }) => states[id]?.needsRefresh)?.id;

  useLayoutEffect(() => {
    if (dayListChanged || staleDayId) reviewLatestButton.current?.focus();
  }, [dayListChanged, staleDayId]);

  useLayoutEffect(() => {
    if (reloadedScope) reloadedNotice.current?.focus();
  }, [reloadedScope]);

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

  const hasConflicts = Object.values(states).some(
    ({ conflicts }) => !!conflicts?.length,
  );

  const canSave = prepared && !dayListChanged && !staleDayId && !hasConflicts;
  const canSend =
    canSave && decisionsReady && !undecided.length && !blockers.length;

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

  function offerDayRefresh(dayId: string) {
    setSelected(dayId);
    setStates((current) => ({
      ...current,
      [dayId]: { ...current[dayId], needsRefresh: true },
    }));
    setIssue(undefined);
    setError("");
  }

  function offerDayListReload() {
    setDayListChanged(true);
    setIssue(undefined);
    setError("");
  }

  function reconcileDay(
    previous: State,
    { state: latest, prefill }: Awaited<ReturnType<typeof loadQuotationDay>>,
  ) {
    const { items, conflicts } = refreshQuotationDay({
      previousPreparation: previous.preparation,
      latestPreparation: latest.preparation,
      initialItems: previous.initialItems,
      currentItems: previous.items,
      latestItems: latest.preparation.draft?.items ?? prefill,
      recoveredAttempt: draftWorkflow.recoverDraftAttempt(latest.preparation),
    });

    return {
      ...latest,
      items,
      conflicts,
      reason:
        previous.reason === (previous.preparation.draft?.revisionReason ?? "")
          ? latest.reason
          : previous.reason,
      reviewed: false,
      needsRefresh: false,
      dirty: true,
    };
  }

  async function reloadEventDays() {
    if (flight.current) return;

    flight.current = true;
    setBusy(true);
    setError("");

    try {
      const workflow = await getInquiryWorkflow(organizerId, bookingId);

      const active = activeQuotationDays(workflow).sort((left, right) =>
        left.date.localeCompare(right.date),
      );

      const entries = await Promise.all(
        active.map(async ({ id }) => {
          const latest = await loadQuotationDay(
            bookingId,
            organizerId,
            id,
            referenceOffer,
          );
          const previous = states[id];
          const day =
            previous &&
            (previous.dirty ||
              previous.needsRefresh ||
              latest.state.preparation.draftNeedsRefresh)
              ? reconcileDay(previous, latest)
              : latest.state;

          return [id, day] as const;
        }),
      );

      const next = Object.fromEntries(entries);

      setStates(next);
      setSelected((current) =>
        next[current] ? current : (active[0]?.id ?? ""),
      );
      setRefreshedDays({});
      setReloadedScope({ days: active, dayDecisions: workflow.dayDecisions });
      setDayListChanged(false);
      draftWorkflow.clearDraftAttempts();
      setUndo(undefined);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not reload event days.",
      );
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }

  async function reviewLatestDay(dayId: string) {
    const previous = states[dayId];

    if (!previous || flight.current) return;

    flight.current = true;
    setBusy(true);
    setError("");

    try {
      const workflow = await getInquiryWorkflow(organizerId, bookingId);
      const active = activeQuotationDays(workflow);

      const day = active.find(({ id }) => id === dayId);

      if (!day || !sameDayList(days, active)) {
        offerDayListReload();

        return;
      }

      const latest = await loadQuotationDay(
        bookingId,
        organizerId,
        dayId,
        referenceOffer,
      );
      const refreshed = reconcileDay(previous, latest);

      const decision = workflow.dayDecisions.find(
        ({ eventDayId }) => eventDayId === dayId,
      );

      setRefreshedDays((current) => ({
        ...current,
        [dayId]: { day, decision: decision ?? null },
      }));
      setStates((current) => ({
        ...current,
        [dayId]: refreshed,
      }));
      draftWorkflow.clearDraftAttempt(dayId);
      setUndo((current) => (current?.day === dayId ? undefined : current));
      setSelected(dayId);
      setIssue({
        dayId,
        field: refreshed.conflicts.length ? "adjustments" : "arrangements",
        message: refreshed.conflicts.length
          ? "Choose which adjustments to keep before sending."
          : "Latest plan loaded. Review this day before sending.",
      });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load the latest day.",
      );
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }

  function resolveAdjustment(
    conflict: NonNullable<State["conflicts"]>[number],
    choice: "local" | "saved",
  ) {
    if (!state) return;

    update({
      items: resolveQuotationDayAdjustmentConflict(
        state.items,
        conflict,
        choice,
      ),
      conflicts: state.conflicts?.filter(({ id }) => id !== conflict.id),
    });
  }

  async function persist(reviewed: boolean) {
    if (blockedReason || flight.current || !canSave) return;

    if (reviewed && !canSend) return;

    const { toSave, toValidate } = selectQuotationDays(days, states, reviewed);

    setError("");
    setIssue(undefined);

    for (const { id } of toValidate) {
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

    flight.current = true;
    setBusy(true);

    try {
      const result = await draftWorkflow.persist({
        bookingId,
        organizerId,
        days,
        toSave,
        states,
        sendOptions: reviewed
          ? {
              expiryDays:
                expiry === "" ? null : (Number(expiry) as 1 | 3 | 7 | 14 | 21),
              downPayment: requiredPayment
                ? { type: paymentType, value: parsed! / 100 }
                : null,
              ...(requiredPayment &&
                settings.autoConfirm && { autoConfirm: true }),
              ...(settings.applyPrevious &&
                received > 0 && { previousPaymentMinor: received }),
            }
          : null,
        onDaySaved: (id, savedDay) => {
          setStates((old) => ({ ...old, [id]: savedDay }));
          setUndo((old) => (old?.day === id ? undefined : old));
        },
      });

      if (result?.failedDay) {
        const { id, date, cause } = result.failedDay;

        if (
          cause instanceof ApiError &&
          (cause.status === 404 || cause.status === 409)
        ) {
          const workflow = await getInquiryWorkflow(
            organizerId,
            bookingId,
          ).catch(() => undefined);

          if (workflow && !sameDayList(days, activeQuotationDays(workflow))) {
            offerDayListReload();

            return;
          }

          if (cause.status === 409) {
            offerDayRefresh(id);

            return;
          }
        }

        const message = cause instanceof Error ? cause.message : "Try again.";
        setSelected(id);
        setIssue({
          dayId: id,
          field: "arrangements",
          message: `Could not save ${bookingDate(date)}. ${message}`,
        });

        return;
      }

      if (result?.quotation) onSent(result.quotation);
    } catch (cause) {
      if (
        cause instanceof ApiError &&
        cause.status === 409 &&
        cause.code === "quotation_days_changed"
      ) {
        offerDayListReload();

        return;
      }

      if (
        cause instanceof ApiError &&
        cause.code === "quotation_day_changed" &&
        cause.resourceId &&
        states[cause.resourceId]
      ) {
        offerDayRefresh(cause.resourceId);

        return;
      }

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
        isEditableQuotationExtra(item) &&
        !visibleKeys.has(quotationLineKey(item)),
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
          {dayListChanged && (
            <div role="alert">
              <p>The booking’s event days changed. Reload them to continue.</p>
              <Button
                ref={reviewLatestButton}
                variant="secondary"
                pending={busy}
                onClick={() => void reloadEventDays()}
              >
                Reload event days
              </Button>
            </div>
          )}
          {!dayListChanged && staleDayId && (
            <div role="alert">
              <p>
                Day {days.findIndex(({ id }) => id === staleDayId) + 1} changed.
                Review it before sending.
              </p>
              <Button
                ref={reviewLatestButton}
                variant="secondary"
                pending={busy}
                onClick={() => void reviewLatestDay(staleDayId)}
              >
                Review latest day
              </Button>
            </div>
          )}
          {!dayListChanged && !staleDayId && reloadedScope && (
            <p ref={reloadedNotice} role="status" tabIndex={-1}>
              {days.length
                ? "Event days reloaded. Review the quotation before sending."
                : "No active event days remain for this quotation."}
            </p>
          )}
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
                    {isEditableQuotationExtra(item) && (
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
                {!!state.conflicts?.length && (
                  <div>
                    {state.conflicts.map((conflict) => {
                      const describe = (item: typeof conflict.local) =>
                        item
                          ? `${item.name} · ${formatQuotationMoney(item.fixedPriceMinor ?? 0)}`
                          : "removed";

                      return (
                        <div key={conflict.id}>
                          <p>This adjustment was edited in another draft.</p>
                          <p>Your change · {describe(conflict.local)}</p>
                          <p>Latest saved · {describe(conflict.saved)}</p>
                          <div className="bq-row">
                            <Button
                              variant="secondary"
                              disabled={busy}
                              onClick={() =>
                                resolveAdjustment(conflict, "local")
                              }
                            >
                              {conflict.local
                                ? `Keep my ${formatQuotationMoney(conflict.local.fixedPriceMinor ?? 0)}`
                                : "Keep my removal"}
                            </Button>
                            <Button
                              variant="secondary"
                              disabled={busy}
                              onClick={() =>
                                resolveAdjustment(conflict, "saved")
                              }
                            >
                              {conflict.saved
                                ? `Use saved ${formatQuotationMoney(conflict.saved.fixedPriceMinor ?? 0)}`
                                : "Use saved removal"}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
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
              disabled={busy || !canSave || !!blockedReason}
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
