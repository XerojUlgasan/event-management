import {
  useEffect,
  useRef,
  useState,
  useImperativeHandle,
  type Ref,
} from "react";
import type {
  BookingQuotation,
  QuotationItemInput,
  QuotationPreparation,
  SendQuotationInput,
} from "@event-management/contracts/quotations";
import { MAX_QUOTATION_ITEMS } from "@event-management/contracts/quotations";
import {
  Button,
  Dialog,
  FormField,
  Icon,
  Input,
  Select,
  Textarea,
  Tabs,
} from "@event-management/ui";
import {
  getQuotationComparison,
  prepareQuotation,
  saveQuotationDraft,
  sendQuotation,
} from "../../lib/data/quotations/quotations";
import { QuoteLine, quoteMoney as formatPesosFromMinor } from "./QuoteLine";
import { ApiError } from "../../lib/http/request";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";

export type QuotationDraftNavigation = {
  requestLeave: (proceed: () => void) => void;
};

import "../../styles/workspaces/organizer/booking-quotation-editor.css";

type Day = { id: string; date: string };

type State = {
  preparation: QuotationPreparation;
  items: QuotationItemInput[];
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
  currentOffer: BookingQuotation | null;
  /** Changes each time the parent has reloaded the booking's quotations. */
  revision?: number;
  refreshError?: string;
  onRefresh?: () => void;
  onUnsavedChange?: (unsaved: boolean) => void;
  onSent: (quotation: BookingQuotation) => void;
};

type Adjustment = {
  type: "fee" | "discount";
  index?: number;
  name: string;
  amount: string;
  touched?: boolean;
};

function minor(value: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;

  const [whole, fraction = ""] = value.trim().split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));

  return Number.isSafeInteger(amount) ? amount : null;
}

function money(value: number | null) {
  return value == null ? "" : (value / 100).toFixed(2);
}

function total(items: QuotationItemInput[]) {
  return items.reduce(
    (sum, item) =>
      sum + (item.fixedPriceMinor ?? 0) * (item.type === "discount" ? -1 : 1),
    0,
  );
}

/** Conflicts that reloading the saved quotation can resolve. */
const staleMessages = new Set([
  "The event day, quotation or draft changed. Refresh before continuing",
  "The event day or pricing changed. Review the draft again",
  "The quotation reviews changed. Refresh before sending",
  "Quotation draft changed or is not reviewed",
  "Quotation draft not found",
  "Quotation items must match current pricing",
  "All active event days must be reviewed",
]);

function isStale(cause: unknown) {
  return (
    cause instanceof ApiError &&
    cause.status === 409 &&
    staleMessages.has(cause.message)
  );
}

/** What the server compares before it accepts a save or a send. */
function basis({ preparation: p, pendingIds }: State) {
  return JSON.stringify([
    p.expectedScopeRevision,
    p.expectedPricingRevision,
    p.expectedDayUpdatedAt,
    p.currentOffer?.id,
    p.currentOffer?.updatedAt,
    p.draft?.revision,
    [...pendingIds].sort(),
  ]);
}

export function QuotationComposer({
  navigationRef,
  onClose,
  onOpenPlanning,
  bookingId,
  organizerId,
  days,
  currentOffer,
  revision,
  refreshError,
  onRefresh,
  onUnsavedChange,
  onSent,
}: Props) {
  const [states, setStates] = useState<Record<string, State>>({});
  const [selected, setSelected] = useState(days[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [adjustmentError, setAdjustmentError] = useState<{
    name?: string;
    amount?: string;
  }>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const [savedStatus, setSavedStatus] = useState("");
  const [adjustment, setAdjustment] = useState<Adjustment | null>(null);
  const [review, setReview] = useState(false);
  const [requiredPayment, setRequiredPayment] = useState(true);
  const [paymentType, setPaymentType] = useState<"percentage" | "fixed">(
    "percentage",
  );
  const [paymentValue, setPaymentValue] = useState("20");
  const [expiry, setExpiry] = useState("7");
  const [terms, setTerms] = useState(currentOffer?.terms ?? "");
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState<"save" | "send">();
  const [loadError, setLoadError] = useState("");
  const [removedDays, setRemovedDays] = useState("");
  const [confirmRefresh, setConfirmRefresh] = useState(false);
  const [recheck, setRecheck] = useState(0);
  const flight = useRef(false);
  const loaded = useRef(false);
  const refreshing = useRef(false);
  const recheckAfterSave = useRef(false);
  const saves = useRef(0);
  const termsEdited = useRef(false);
  const latest = useRef({
    states,
    adjusting: "",
    typing: false,
    dates: days,
  });
  const attempt = useRef<{ body: string; id: string } | null>(null);

  const [leave, setLeave] = useState<() => void>();
  const [undo, setUndo] = useState<{
    day: string;
    item: QuotationItemInput;
    index: number;
  }>();
  function requestLeave(proceed: () => void) {
    if (flight.current) return;

    if (Object.values(states).some((day) => day.dirty)) setLeave(() => proceed);
    else proceed();
  }
  useImperativeHandle(navigationRef, () => ({ requestLeave }));
  useEffect(() => {
    latest.current = {
      states,
      adjusting: adjustment ? selected : "",
      typing: !!adjustment?.touched,
      // Keeps removed days nameable after they leave the booking.
      dates: [
        ...days,
        ...latest.current.dates.filter(
          (old) => !days.some((day) => day.id === old.id),
        ),
      ],
    };
  });

  function finishRefresh() {
    refreshing.current = false;
    flight.current = false;
    setBusy(false);
  }

  useEffect(() => {
    if (refreshError && refreshing.current) finishRefresh();
  }, [refreshError]);

  // Drops removed days at once, so nothing can act on them while days reload.
  useEffect(() => {
    if (!loaded.current) return;

    const { states: old, adjusting, typing, dates } = latest.current;

    const isOpen = (id: string) => days.some((day) => day.id === id);

    const removed = dates.filter(({ id }) => !isOpen(id) && old[id]);

    if (!removed.length) return;

    const lost = removed.filter(
      ({ id }) => old[id].dirty || (typing && adjusting === id),
    );

    if (lost.length)
      setRemovedDays(lost.map(({ date }) => bookingDate(date)).join(", "));

    if (adjusting && !isOpen(adjusting)) {
      setAdjustment(null);
      setAdjustmentError({});
    }

    setStates((all) =>
      Object.fromEntries(Object.entries(all).filter(([id]) => isOpen(id))),
    );
    // Prefer a day that is already loaded, so its edits stay reachable.
    setSelected((id) =>
      isOpen(id)
        ? id
        : ((days.find((day) => old[day.id]) ?? days[0])?.id ?? ""),
    );
  }, [JSON.stringify(days.map((day) => day.id))]);

  useEffect(() => {
    let active = true;
    const savesAtStart = saves.current;
    setLoading(!loaded.current);
    setLoadError("");
    Promise.all(
      days.map(async (day) => {
        const [{ preparation }, comparison] = await Promise.all([
          prepareQuotation(bookingId, day.id, organizerId),
          getQuotationComparison(organizerId, bookingId, day.id),
        ]);

        if (preparation.eventDayId !== day.id)
          throw new Error(
            "Quotation preparation does not match the event day.",
          );

        const previous = currentOffer?.days.find(
          (s) => s.eventDayId === day.id,
        );

        const charges =
          preparation.draft?.items ??
          previous?.items.map(({ amountMinor: _, ...item }) => item) ??
          [];

        const items = [
          ...preparation.items.map(({ item }) => item),
          ...charges.filter(
            (item) => item.type === "fee" || item.type === "discount",
          ),
        ].map((item, sortOrder) => ({ ...item, sortOrder }));

        return [
          day.id,
          {
            preparation,
            items,
            reason: preparation.draft?.revisionReason ?? "",
            pendingIds:
              comparison?.reviews
                .filter((r) => r.status === "pending")
                .map((r) => r.id) ?? [],
            reviewed: !!preparation.draft?.reviewedAt,
            dirty: false,
          } as State,
        ] as const;
      }),
    )
      .then((entries) => {
        if (!active) return;

        if (!refreshing.current) {
          // A save that overlapped this load makes its draft revisions old.
          if (flight.current) {
            recheckAfterSave.current = true;

            return;
          }

          if (saves.current !== savesAtStart) {
            setRecheck((n) => n + 1);

            return;
          }
        }

        const local = latest.current;
        let outdated = false;

        const next = entries.map(([id, fresh]) => {
          const old = local.states[id];

          if (
            refreshing.current ||
            !old ||
            (!old.dirty && local.adjusting !== id)
          )
            return [id, fresh] as const;

          if (basis(old) !== basis(fresh)) outdated = true;

          return [id, old] as const;
        });

        const unreviewed =
          next.find(([, day]) => !day.reviewed)?.[0] ?? days[0]?.id ?? "";

        setStates(Object.fromEntries(next));
        setStale(outdated ? "save" : undefined);
        setSelected((id) =>
          loaded.current && days.some((day) => day.id === id) ? id : unreviewed,
        );

        if (!termsEdited.current)
          setTerms(
            entries.find(([, v]) => v.preparation.draft)?.[1].preparation.draft
              ?.terms ??
              currentOffer?.terms ??
              "",
          );

        if (refreshing.current) {
          setUndo(undefined);
          setSavedStatus("Quotation refreshed");
        }

        // The review step needs every day confirmed on its current version.
        if (refreshing.current || next.some(([, day]) => !day.reviewed))
          setReview(false);

        loaded.current = true;

        if (refreshing.current) finishRefresh();
      })
      .catch((cause) => {
        if (!active) return;

        setLoadError(
          cause instanceof Error
            ? cause.message
            : "Unable to prepare quotation.",
        );

        if (refreshing.current) finishRefresh();
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    bookingId,
    organizerId,
    JSON.stringify(days.map((day) => day.id)),
    revision,
    recheck,
  ]);

  const dirtyDays = days.flatMap((day, i) =>
    states[day.id]?.dirty ? [`Day ${i + 1}`] : [],
  );

  const unsaved = dirtyDays.length > 0 || !!adjustment?.touched;

  useEffect(() => onUnsavedChange?.(unsaved), [unsaved]);

  function refresh() {
    if (flight.current) return;

    setConfirmRefresh(false);
    setError("");
    refreshing.current = true;
    flight.current = true;
    setBusy(true);
    onRefresh?.();
  }

  const refreshProblem = refreshError || loadError;

  const refreshNotice = (stale || refreshProblem) && (
    <div role="alert" className="bq-note">
      {stale && (
        <p>
          {stale === "send"
            ? "This quotation has changed. It was not sent."
            : "This quotation has changed. Your changes have not been saved."}
        </p>
      )}
      {refreshProblem && <p>{refreshProblem}</p>}
      <Button
        variant="secondary"
        pending={busy}
        onClick={() => (dirtyDays.length ? setConfirmRefresh(true) : refresh())}
      >
        Refresh quotation
      </Button>
    </div>
  );

  const state = states[selected];

  const allReviewed =
    days.length > 0 &&
    days.every((day) => states[day.id]?.reviewed && !states[day.id]?.dirty);

  const grandTotal = days.reduce(
    (sum, day) => sum + total(states[day.id]?.items ?? []),
    0,
  );

  const currentDay = currentOffer?.days.find(
    (day) => day.eventDayId === selected,
  );

  const compare = (items: QuotationItemInput[]) =>
    JSON.stringify(
      items.map((i) => [
        i.type,
        i.name,
        i.packageId,
        i.venueId,
        i.serviceId,
        i.description,
        i.fixedPriceMinor,
        i.totalHours,
      ]),
    );

  const changed =
    !!currentDay &&
    state &&
    (compare(state.items) !== compare(currentDay.items) ||
      state.pendingIds.length > 0);
  function update(patch: Partial<State>) {
    setStates((old) => ({
      ...old,
      [selected]: { ...old[selected], ...patch, dirty: true, reviewed: false },
    }));
    setError("");
    setSavedStatus("");
  }
  async function confirmDay(reviewed = true) {
    if (!state || flight.current) return;

    const itemProblems = state.preparation.items.flatMap((i) => i.blockers);

    if (state.preparation.blockers.length) {
      setError(
        itemProblems.length
          ? `${itemProblems.join(". ")}. Fix this in Planning before saving.`
          : state.preparation.blockers.join(". "),
      );

      return;
    }

    const unpriced = state.items.find(
      (item) => !item.name.trim() || item.fixedPriceMinor == null,
    );

    if (unpriced) {
      setError(
        `Set a price for ${unpriced.name || "every charge"} in Planning before saving.`,
      );

      return;
    }

    if (total(state.items) < 0) {
      setError(
        `Day ${number} discounts exceed charges by ${formatPesosFromMinor(-total(state.items))}.`,
      );

      return;
    }

    if (reviewed && changed && !state.reason.trim()) {
      setError(`Enter a reason for changing Day ${number}.`);

      return;
    }

    flight.current = true;
    setBusy(true);
    setSaving(true);
    setError("");

    try {
      const p = state.preparation;

      const { draft } = await saveQuotationDraft(
        bookingId,
        {
          eventDayId: selected,
          expectedScopeRevision: p.expectedScopeRevision,
          expectedPricingRevision: p.expectedPricingRevision,
          expectedDayUpdatedAt: p.expectedDayUpdatedAt,
          currentOffer: p.currentOffer,
          expectedDraftRevision: p.draft?.revision ?? null,
          terms: terms.trim() || null,
          revisionReason: state.reason.trim() || null,
          items: state.items.map((item, sortOrder) => ({ ...item, sortOrder })),
          reviewed,
        },
        organizerId,
      );

      setStates((old) => ({
        ...old,
        [selected]: {
          ...old[selected],
          preparation: { ...p, draft },
          items: draft.items,
          reviewed: !!draft.reviewedAt,
          dirty: false,
        },
      }));

      const next = days.find(
        (day) =>
          day.id !== selected &&
          (!states[day.id]?.reviewed || states[day.id]?.dirty),
      );

      saves.current++;
      termsEdited.current = false;
      setRemovedDays("");

      if (stale) setRecheck((n) => n + 1);

      setUndo(undefined);
      setSavedStatus(`Day ${number} ${reviewed ? "confirmed" : "draft saved"}`);

      if (reviewed) {
        if (next) setSelected(next.id);
        else setReview(true);
      }
    } catch (cause) {
      if (isStale(cause)) setStale("save");
      else
        setError(
          cause instanceof Error ? cause.message : "Unable to confirm day.",
        );
    } finally {
      flight.current = false;

      if (recheckAfterSave.current) {
        recheckAfterSave.current = false;
        setRecheck((n) => n + 1);
      }

      setBusy(false);
      setSaving(false);
    }
  }
  function saveAdjustment() {
    if (!adjustment || !state) return;

    const value = minor(adjustment.amount);

    const raw = adjustment.amount.trim();
    const amountError = !raw
      ? "Enter an amount."
      : /^-?\d+(?:\.\d+)?$/.test(raw) && Number(raw) <= 0
        ? "Enter an amount greater than ₱0."
        : /^\d+\.\d{3,}$/.test(raw)
          ? "Use up to two decimal places."
          : value == null
            ? "Enter a number such as 1500.00."
            : "";
    const nameError = adjustment.name.trim()
      ? ""
      : `Enter a ${adjustment.type} name.`;

    if (nameError || amountError) {
      setAdjustmentError({ name: nameError, amount: amountError });
      (nameError ? nameRef : amountRef).current?.focus();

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
      fixedPriceMinor: value!,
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
      setAdjustmentError({
        amount:
          adjustment.type === "discount"
            ? `This discount exceeds the remaining charges for Day ${number}.`
            : `This fee would leave Day ${number} below zero.`,
      });
      amountRef.current?.focus();

      return;
    }

    setAdjustmentError({});
    update({ items });
    setAdjustment(null);
  }
  async function send() {
    if (flight.current || !allReviewed) return;

    const parsed = minor(paymentValue);

    if (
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

    const body: Omit<SendQuotationInput, "requestId"> = {
      days: days.map((day) => ({
        eventDayId: day.id,
        expectedDraftRevision: states[day.id].preparation.draft!.revision,
        expectedPendingReviewIds: states[day.id].pendingIds,
      })),
      terms: terms.trim() || null,
      expiryDays:
        expiry === "" ? null : (Number(expiry) as 1 | 3 | 7 | 14 | 21),
      downPayment: requiredPayment
        ? { type: paymentType, value: parsed! / 100 }
        : null,
    };

    const serialized = JSON.stringify(body);

    if (attempt.current?.body !== serialized)
      attempt.current = { body: serialized, id: crypto.randomUUID() };

    flight.current = true;
    setBusy(true);
    setError("");

    try {
      const { quotation } = await sendQuotation(
        bookingId,
        { ...body, requestId: attempt.current.id },
        organizerId,
      );
      attempt.current = null;
      setReview(false);
      onSent(quotation);
    } catch (cause) {
      if (isStale(cause)) setStale("send");
      else
        setError(
          cause instanceof Error ? cause.message : "Unable to send quotation.",
        );
    } finally {
      flight.current = false;

      if (recheckAfterSave.current) {
        recheckAfterSave.current = false;
        setRecheck((n) => n + 1);
      }

      setBusy(false);
    }
  }

  const number = days.findIndex((d) => d.id === selected) + 1;

  const fees =
    state?.items.filter((i) => i.type === "fee" || i.type === "discount") ?? [];

  const value = minor(paymentValue) ?? 0;
  const due =
    paymentType === "fixed"
      ? value
      : Number((BigInt(grandTotal) * BigInt(value) + 5000n) / 10000n);

  const add = (type: Adjustment["type"]) => {
    setAdjustmentError({});
    setAdjustment({ type, name: "", amount: "" });
  };

  return (
    <section className="bq" aria-label="Booking quotation editor">
      <header className="bq-row">
        <span className="bq-pill">Private draft</span>
        <small aria-live="polite">
          {days.filter((d) => states[d.id]?.reviewed).length} of {days.length}{" "}
          confirmed
        </small>
        <Button
          variant="secondary"
          icon="save"
          disabled={busy || !state}
          onClick={() => confirmDay(false)}
        >
          Save draft
        </Button>
      </header>
      <p role="status">
        {saving
          ? "Saving draft…"
          : dirtyDays.length
            ? `Unsaved changes on ${dirtyDays.join(", ")}`
            : savedStatus}
      </p>
      {currentOffer?.responseMessage && (
        <p className="bq-note">
          Customer’s message · {currentOffer.responseMessage}
        </p>
      )}
      {loading && <p role="status">Preparing quotation…</p>}
      {state && (
        <>
          <Tabs
            className="bq-tabs"
            aria-label="Event days"
            items={days.map((day, i) => ({
              value: day.id,
              disabled: busy || !states[day.id],
              label: (
                <div>
                  Day {i + 1}{" "}
                  {states[day.id]?.reviewed && <Icon name="check" size={15} />}
                  <small>{bookingDate(day.date)}</small>
                </div>
              ),
            }))}
            active={selected}
            onChange={(id) => {
              setError("");
              setSelected(id);
            }}
          />
          <div>
            <small>Fixed from the event day</small>
            {state.items
              .filter((i) => i.type !== "fee" && i.type !== "discount")
              .map((item) => (
                <QuoteLine
                  key={item.id}
                  item={item}
                  amount={item.fixedPriceMinor}
                />
              ))}
            {state.preparation.blockers.map((text) => (
              <p key={text}>{text}</p>
            ))}
            {!state.preparation.items.length && (
              <p>No package, venue or service selected.</p>
            )}
            {onOpenPlanning && (
              <Button variant="link" onClick={() => onOpenPlanning(selected)}>
                View planning
              </Button>
            )}
          </div>
          <div>
            <div className="bq-row">
              <b>Fees &amp; discounts</b>
              <small>
                {fees.length} {fees.length === 1 ? "item" : "items"}
              </small>
            </div>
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
                        setAdjustmentError({});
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
                      onClick={() => {
                        setUndo({ day: selected, item, index });
                        update({
                          items: state.items.filter((_, i) => i !== index),
                        });
                      }}
                    />
                  </div>
                </QuoteLine>
              ),
            )}
            {undo?.day === selected && (
              <div role="status" className="bq-row">
                {undo.item.name} removed
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    const items = [...state.items];
                    items.splice(undo.index, 0, undo.item);
                    update({ items });
                    setUndo(undefined);
                  }}
                >
                  Undo
                </Button>
              </div>
            )}
          </div>
          {changed && (
            <label>
              Reason for this day’s revision
              <Textarea
                disabled={busy}
                value={state.reason}
                onChange={(e) => update({ reason: e.target.value })}
              />
            </label>
          )}
          <div className="bq-bill" aria-live="polite">
            <div className="bq-row">
              Day {number} subtotal
              <b>{formatPesosFromMinor(total(state.items))}</b>
            </div>
            <div className="bq-row">
              <b>Booking total</b>
              <strong>{formatPesosFromMinor(grandTotal)}</strong>
            </div>
          </div>
          <div className="bq-actions">
            <Button
              pending={busy}
              icon="check"
              disabled={
                !!state.preparation.blockers.length || !state.items.length
              }
              onClick={() => (allReviewed ? setReview(true) : confirmDay())}
            >
              {allReviewed ? "Review quotation" : "Confirm day " + number}
            </Button>
            <Button
              variant="secondary"
              disabled={busy || state.items.length >= MAX_QUOTATION_ITEMS}
              icon="plus"
              aria-label="Add fee"
              title="Add fee"
              onClick={() => add("fee")}
            >
              Add fee
            </Button>
            <Button
              variant="secondary"
              disabled={busy || state.items.length >= MAX_QUOTATION_ITEMS}
              icon="minus"
              aria-label="Add discount"
              title="Add discount"
              onClick={() => add("discount")}
            >
              Add discount
            </Button>
          </div>
          {state.items.length >= MAX_QUOTATION_ITEMS && (
            <p>Day {number} has reached its item limit.</p>
          )}
        </>
      )}
      {error && !review && !adjustment && <p role="alert">{error}</p>}
      {!review && refreshNotice}
      {removedDays && (
        <p role="alert">
          {removedDays} can no longer be quoted. Its unsaved changes were not
          saved.
        </p>
      )}
      {confirmRefresh && (
        <Dialog
          title="Refresh quotation?"
          onClose={() => setConfirmRefresh(false)}
          actions={
            <>
              <Button
                variant="secondary"
                onClick={() => setConfirmRefresh(false)}
              >
                Keep editing
              </Button>
              <Button variant="danger" onClick={refresh}>
                Refresh quotation
              </Button>
            </>
          }
        >
          Your unsaved changes on {dirtyDays.join(", ")} will be replaced with
          the latest saved quotation.
        </Dialog>
      )}
      {onClose && (
        <Button variant="secondary" onClick={() => requestLeave(onClose)}>
          Back to sent quotation
        </Button>
      )}
      {leave && (
        <Dialog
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
          Confirmed days will stay saved.
        </Dialog>
      )}
      {adjustment && (
        <Dialog
          title={`${adjustment.index == null ? "Add" : "Edit"} ${adjustment.type}`}
          intro={`Day ${number} · ${bookingDate(days.find((day) => day.id === selected)?.date ?? "")}`}
          initialFocus={nameRef}
          onClose={() => {
            setAdjustment(null);
            setAdjustmentError({});
          }}
          actions={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setAdjustment(null);
                  setAdjustmentError({});
                }}
              >
                Cancel
              </Button>
              <Button onClick={saveAdjustment}>
                {adjustment.index == null
                  ? `Add ${adjustment.type}`
                  : "Save changes"}
              </Button>
            </>
          }
        >
          <div className="booking-quote-form">
            <FormField label="Name" error={adjustmentError.name}>
              {(field) => (
                <Input
                  {...field}
                  ref={nameRef}
                  value={adjustment.name}
                  onChange={(e) =>
                    setAdjustment({
                      ...adjustment,
                      name: e.target.value,
                      touched: true,
                    })
                  }
                />
              )}
            </FormField>
            <FormField label="Amount (₱)" error={adjustmentError.amount}>
              {(field) => (
                <Input
                  {...field}
                  ref={amountRef}
                  inputMode="decimal"
                  value={adjustment.amount}
                  onChange={(e) =>
                    setAdjustment({
                      ...adjustment,
                      amount: e.target.value,
                      touched: true,
                    })
                  }
                />
              )}
            </FormField>
          </div>
        </Dialog>
      )}
      {review && (
        <Dialog
          title="Review quotation"
          intro="One quotation covers all event days."
          onClose={() => {
            if (!busy) {
              setReview(false);
              setError("");
            }
          }}
          actions={
            <>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setReview(false);
                  setError("");
                }}
              >
                Back
              </Button>
              <Button pending={busy} onClick={() => void send()}>
                Send quotation
              </Button>
            </>
          }
        >
          <div className="booking-quote-form">
            {days.map((day, i) => (
              <div className="booking-quote-total" key={day.id}>
                <span>
                  Day {i + 1} · {bookingDate(day.date)}
                </span>
                <strong>
                  {formatPesosFromMinor(total(states[day.id]?.items ?? []))}
                </strong>
              </div>
            ))}
            <div className="booking-quote-total">
              <strong>Total</strong>
              <strong>{formatPesosFromMinor(grandTotal)}</strong>
            </div>
            <label className="booking-quote-check">
              <input
                type="checkbox"
                checked={requiredPayment}
                onChange={(e) => setRequiredPayment(e.target.checked)}
              />
              Require down payment
            </label>
            {requiredPayment && (
              <div className="booking-quote-payment">
                <label>
                  Unit
                  <Select
                    value={paymentType}
                    onChange={(e) => {
                      setPaymentType(e.target.value as "percentage" | "fixed");
                      setPaymentValue("");
                    }}
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Pesos (₱)</option>
                  </Select>
                </label>
                <label>
                  {paymentType === "percentage"
                    ? "Percentage (%)"
                    : "Amount (₱)"}
                  <Input
                    inputMode="decimal"
                    value={paymentValue}
                    onChange={(e) => setPaymentValue(e.target.value)}
                  />
                </label>
              </div>
            )}
            {requiredPayment && (
              <div className="bq-bill" aria-live="polite">
                <div className="bq-row">
                  Down payment<b>{formatPesosFromMinor(due)}</b>
                </div>
                <div className="bq-row">
                  Remaining balance
                  <b>{formatPesosFromMinor(grandTotal - due)}</b>
                </div>
              </div>
            )}
            <label>
              Quotation expiry
              <Select
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
              >
                <option value="1">1 day</option>
                <option value="3">3 days</option>
                <option value="7">1 week</option>
                <option value="14">2 weeks</option>
                <option value="21">3 weeks</option>
                <option value="">No expiry</option>
              </Select>
            </label>
            <label>
              Terms
              <Textarea
                value={terms}
                onChange={(e) => {
                  termsEdited.current = true;
                  setTerms(e.target.value);
                }}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            {refreshNotice}
          </div>
        </Dialog>
      )}
    </section>
  );
}
