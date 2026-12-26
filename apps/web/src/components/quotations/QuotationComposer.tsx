import "../../styles/booking-requests/booking-flow-dialog.css";
import {
  useEffect,
  useRef,
  useState,
  useImperativeHandle,
  type Ref,
} from "react";
import type { EventDayDecision } from "@event-management/contracts/inquiry-workflow";
import { getInquiryWorkflow } from "../../lib/data/booking-requests/inquiry-workflow";
import type {
  BookingQuotation,
  QuotationItemInput,
  QuotationPreparation,
  SendQuotationInput,
} from "@event-management/contracts/quotations";
import {
  MAX_QUOTATION_ITEMS,
  MAX_QUOTATION_DESCRIPTION_LENGTH,
  MAX_QUOTATION_REASON_LENGTH,
} from "@event-management/contracts/quotations";
import {
  Button,
  Dialog,
  FormField,
  Icon,
  Input,
  Textarea,
  Tabs,
} from "@event-management/ui";
import {
  getQuotationComparison,
  prepareQuotation,
  saveQuotationDraft,
  sendQuotation,
} from "../../lib/data/quotations/quotations";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";
import { QuoteLine } from "./QuoteLine";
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
  currentOffer: BookingQuotation | null;
  onSent: (quotation: BookingQuotation) => void;
};

type Adjustment = {
  type: "fee" | "discount";
  index?: number;
  name: string;
  amount: string;
};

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
  currentOffer,
  onSent,
}: Props) {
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
  const [adjustment, setAdjustment] = useState<Adjustment | null>(null);
  const [settings, setSettings] = useState<QuotationSettings>({
    requiredPayment: currentOffer
      ? currentOffer.downPaymentMinor !== null
      : true,
    paymentType: currentOffer ? "fixed" : "percentage",
    paymentValue: currentOffer ? money(currentOffer.downPaymentMinor) : "20",
    expiry: currentOffer ? String(currentOffer.expiryDays ?? "") : "7",
    terms: currentOffer?.terms ?? "",
  });
  const [settingsDirty, setSettingsDirty] = useState(false);
  const { requiredPayment, paymentType, paymentValue, expiry, terms } =
    settings;
  const [loading, setLoading] = useState(true);
  const flight = useRef(false);
  const attempt = useRef<{ body: string; id: string } | null>(null);

  const [leave, setLeave] = useState<() => void>();
  const [undo, setUndo] = useState<{
    day: string;
    item: QuotationItemInput;
    index: number;
  }>();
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

        const previous = currentOffer?.days.find(
          (s) => s.eventDayId === day.id,
        );

        const prepared = preparation.items.map(({ item }) => item);

        const previousItems = previous?.items.map(
          ({ amountMinor: _, ...item }) => item,
        );

        const chargeSource =
          preparation.agreedAmountMinor != null
            ? prepared
            : (previousItems ?? prepared);

        const isAdjustment = ({ type }: QuotationItemInput) =>
          type === "fee" || type === "discount";

        const items = (
          preparation.draft?.items ?? [
            ...prepared.filter((item) => !isAdjustment(item)),
            ...chargeSource.filter(isAdjustment),
          ]
        ).map((item, sortOrder) => ({ ...item, sortOrder }));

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
          },
        ] as const;
      }),
    )
      .then((entries) => {
        if (active) {
          setStates(Object.fromEntries(entries));
          setSelected(
            entries.find(([, v]) => !v.reviewed)?.[0] ?? days[0]?.id ?? "",
          );

          const saved = entries.find(
            ([, value]) => value.preparation.draft,
          )?.[1].preparation.draft;

          if (saved)
            setSettings((settings) => ({
              ...settings,
              terms: saved.terms ?? "",
            }));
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

  const unpricedDay = days.find(({ id }) => {
    const day = states[id];

    return !day?.reviewed || day.dirty || day.preparation.blockers.length > 0;
  });

  const allReviewed = days.length > 0 && !unpricedDay;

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
  }
  async function confirmDay(reviewed = true) {
    if (!state || flight.current) return;

    if (
      state.items.some(
        (item) => !item.name.trim() || item.fixedPriceMinor == null,
      )
    ) {
      setError("Enter a name and price for every charge.");

      return;
    }

    if (total(state.items) < 0) {
      setError("Discounts cannot exceed this day's charges.");

      return;
    }

    if (reviewed && changed && !state.reason.trim()) {
      setError("Enter a reason for this day's changes.");

      return;
    }

    flight.current = true;
    setBusy(true);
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

      setUndo(undefined);

      if (reviewed && next) setSelected(next.id);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to confirm day.",
      );
    } finally {
      flight.current = false;
      setBusy(false);
    }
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
  async function send() {
    if (flight.current || !allReviewed || !decisionsReady || undecided.length)
      return;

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

  const number = days.findIndex((d) => d.id === selected) + 1;

  const fees =
    state?.items.filter((i) => i.type === "fee" || i.type === "discount") ?? [];

  const value = minor(paymentValue) ?? 0;
  const due =
    paymentType === "fixed"
      ? value
      : Number((BigInt(grandTotal) * BigInt(value) + 5000n) / 10000n);

  const add = (type: Adjustment["type"]) => {
    setError("");
    setAdjustment({ type, name: "", amount: "" });
  };

  const canSend =
    !loading && allReviewed && decisionsReady && undecided.length === 0;

  return (
    <section
      className="bq quotation-composer"
      aria-label="Booking quotation editor"
    >
      <div className="booking-summary-layout quotation-composer-layout">
        <div className="quotation-composer-days">
          <header className="bq-row">
            <h2>{currentOffer ? "Revise quotation" : "Prepare quotation"}</h2>
            <small aria-live="polite">
              {days.filter((d) => states[d.id]?.reviewed).length} of{" "}
              {days.length} priced
            </small>
          </header>
          {currentOffer?.responseMessage && (
            <p className="bq-note">
              Customer’s message · {currentOffer.responseMessage}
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
                      Day {i + 1}{" "}
                      {states[day.id]?.reviewed && (
                        <Icon name="check" size={15} />
                      )}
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
              <div>
                <small>From the event day</small>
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
                  <Button
                    variant="link"
                    onClick={() => requestLeave(() => onOpenPlanning(selected))}
                  >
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
                    maxLength={MAX_QUOTATION_REASON_LENGTH}
                    value={state.reason}
                    onChange={(e) => update({ reason: e.target.value })}
                  />
                </label>
              )}
              <div className="bq-bill" aria-live="polite">
                <div className="bq-row">
                  Day {number} subtotal
                  <b>{formatQuotationMoney(total(state.items))}</b>
                </div>
              </div>
              <div className="bq-actions">
                <Button
                  pending={busy}
                  icon="check"
                  disabled={
                    !!state.preparation.blockers.length ||
                    !state.items.length ||
                    (state.reviewed && !state.dirty)
                  }
                  onClick={() => void confirmDay()}
                >
                  Save day pricing
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy || state.items.length >= MAX_QUOTATION_ITEMS}
                  icon="plus"
                  aria-label="Add fee"
                  title="Add fee"
                  onClick={() => add("fee")}
                >
                  Fee
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy || state.items.length >= MAX_QUOTATION_ITEMS}
                  icon="minus"
                  aria-label="Add discount"
                  title="Add discount"
                  onClick={() => add("discount")}
                >
                  Discount
                </Button>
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
                    setSettingsDirty(true);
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
            busy={busy}
            pricingDate={
              !loading &&
              decisionsReady &&
              !undecided.length &&
              unpricedDay &&
              states[unpricedDay.id]
                ? bookingDate(unpricedDay.date)
                : undefined
            }
            onChange={(patch) => {
              setSettings((previous) => ({ ...previous, ...patch }));
              setSettingsDirty(true);
            }}
          />
          <div className="quotation-composer-actions">
            <strong className="quotation-composer-mobile-total">
              {formatQuotationMoney(grandTotal)}
            </strong>
            <Button
              variant="secondary"
              disabled={busy || !state}
              onClick={() => confirmDay(false)}
            >
              Save draft
            </Button>
            <Button
              pending={busy}
              disabled={!canSend}
              onClick={() => void send()}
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
