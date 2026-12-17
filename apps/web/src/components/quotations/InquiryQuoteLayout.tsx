import { useId, useState, type ReactNode } from "react";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import {
  MAX_QUOTATION_AMOUNT_MINOR,
  MAX_QUOTATION_ITEMS,
  type QuotationItem,
} from "@event-management/contracts/quotations";
import { Button } from "@event-management/ui";
import {
  quotationBookingItems,
  quotationSubtotal,
  quotationItemAmount,
  quotationItemsForDay,
  quoteBudget,
  type QuoteAdjustment,
} from "../../lib/data/quotations/quote-arrangements";
import {
  formatPesosFromMinor,
  formatSignedPesosFromMinor,
} from "../../lib/utils/formatting/money";
import { QuotationDay } from "./QuotationDay";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";
import { QuotationAdjustmentDialog } from "./QuotationAdjustmentDialog";
import {
  BookingCoverage,
  QuotationLineItems,
  quotationDayTime,
  quoteDayLabel,
} from "./QuotationEventScope";

export function InquiryQuoteLayout({
  scope,
  dayBlockers,
  base,
  addonItems,
  manualItems,
  total,
  incomplete,
  editable,
  badge,
  children,
  options,
  actions,
  onEditDay,
  onEditing,
  onAdjustments,
  modern,
}: {
  scope: EventScope;
  dayBlockers?: Record<string, string>;
  base: number;
  addonItems: QuotationItem[];
  manualItems: QuoteAdjustment[];
  total: number;
  incomplete: boolean;
  editable: boolean;
  badge: ReactNode;
  children?: ReactNode;
  options?: ReactNode;
  actions?: ReactNode;
  onEditDay?: (dayId?: string) => void;
  onEditing: (editing: boolean) => void;
  onAdjustments: (items: QuoteAdjustment[]) => void;
  modern: boolean;
}) {
  const { days } = scope;
  const id = useId();

  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(days[0] ? [days[0].id] : []),
  );

  const [editing, setEditing] = useState<QuoteAdjustment>();

  const allExpanded = days.every((day) => expanded.has(day.id));

  const dayIds = new Set(days.map((day) => day.id));

  const bookingAdjustments = manualItems.filter(
    (item) =>
      item.eventDayIds.length !== 1 &&
      item.eventDayIds.every((dayId) => dayIds.has(dayId)),
  );

  const removed = manualItems.filter((item) =>
    item.eventDayIds.some((dayId) => !dayIds.has(dayId)),
  );

  const bookingItems = quotationBookingItems(addonItems, scope);
  const bookingSubtotal = quotationSubtotal(
    [...bookingItems, ...bookingAdjustments],
    base,
  );
  const hasDayCharges =
    bookingItems.length < addonItems.length ||
    bookingAdjustments.length + removed.length < manualItems.length;

  const canAdd = manualItems.length + addonItems.length < MAX_QUOTATION_ITEMS;

  function open(item: QuoteAdjustment) {
    setEditing(item);
    onEditing(true);
  }

  function close() {
    setEditing(undefined);
    onEditing(false);
  }

  function save(item: QuoteAdjustment) {
    const next = manualItems.some((existing) => existing.id === item.id)
      ? manualItems.map((existing) =>
          existing.id === item.id ? item : existing,
        )
      : [...manualItems, item];

    onAdjustments(next);

    if (item.eventDayIds.length === 1)
      setExpanded(new Set([...expanded, ...item.eventDayIds]));

    close();
    restoreFocus(`${id}-item-${item.id}`);
  }

  function remove(item: QuoteAdjustment) {
    onAdjustments(manualItems.filter((existing) => existing.id !== item.id));
    close();
    const [dayId] = item.eventDayIds;
    const target =
      item.eventDayIds.length === 1 && dayId && dayIds.has(dayId)
        ? dayId
        : "whole";
    restoreFocus(`${id}-add-${target}`);
  }

  function restoreFocus(target: string) {
    window.requestAnimationFrame(() => {
      (
        document.getElementById(target) ??
        document.getElementById(`${id}-whole`)
      )?.focus();
    });
  }

  function addButton(dayId: string | null, label: string) {
    return (
      <Button
        id={`${id}-add-${dayId ?? "whole"}`}
        variant="secondary"
        size="small"
        icon="plus"
        aria-label={`Add fee or discount to ${label}`}
        aria-haspopup="dialog"
        disabled={!canAdd}
        onClick={() =>
          open({
            id: crypto.randomUUID(),
            description: "",
            amountMinor: 0,
            direction: "add",
            kind: "addition",
            serviceId: null,
            eventDayIds: dayId ? [dayId] : [],
          })
        }
      >
        Add fee or discount
      </Button>
    );
  }

  function adjustment(item: QuoteAdjustment) {
    return (
      <div className="quote-line quote-adjustment" key={item.id}>
        <span>
          {item.description}
          {item.eventDayIds.length > 1 && (
            <BookingCoverage scope={scope} item={item} />
          )}
        </span>
        {editable && (
          <Button
            id={`${id}-item-${item.id}`}
            variant="plain"
            size="icon"
            icon="edit"
            aria-label={`Edit ${item.direction === "deduct" ? "discount" : "fee"}: ${item.description}`}
            aria-haspopup="dialog"
            onClick={() => open(item)}
          />
        )}
        <strong
          className={
            item.direction === "deduct" ? "quotation-amount-deduct" : undefined
          }
        >
          {formatSignedPesosFromMinor(quotationItemAmount(item))}
        </strong>
      </div>
    );
  }

  return (
    <div className="quote-layout">
      <section className="quote-days" aria-labelledby={`${id}-days`}>
        <header className="quote-section-heading">
          <h2 id={`${id}-days`}>Event days</h2>
          {days.length > 0 && (
            <span className="quotation-lede">{scope.timeZone}</span>
          )}
          {days.length > 1 && (
            <Button
              variant="plain"
              size="small"
              onClick={() => setExpanded(new Set(allExpanded ? [] : dayIds))}
            >
              {allExpanded ? "Collapse all" : "Expand all"}
            </Button>
          )}
        </header>
        {!days.length && (
          <>
            <p className="quotation-lede">No event days are set.</p>
            {editable && onEditDay && (
              <Button variant="plain" size="small" onClick={() => onEditDay()}>
                Open Planning
              </Button>
            )}
          </>
        )}
        {days.map((day, index) => {
          const label = quoteDayLabel(index);

          const charges = quotationItemsForDay(addonItems, day.id);

          const adjustments = manualItems.filter(
            (item) =>
              item.eventDayIds.length === 1 && item.eventDayIds[0] === day.id,
          );

          const missingDetails =
            dayBlockers?.[day.id] ??
            (!dayBlockers && (!day.startsAt || !day.endsAt)
              ? "Enter the event times."
              : null);

          return (
            <QuotationDay
              key={day.id}
              label={label}
              time={quotationDayTime(day, scope.timeZone)}
              items={[...charges, ...adjustments]}
              incomplete={!!missingDetails}
              expanded={expanded.has(day.id)}
              onToggle={() => {
                setExpanded((current) => {
                  const next = new Set(current);

                  if (current.has(day.id)) next.delete(day.id);
                  else next.add(day.id);

                  return next;
                });
              }}
            >
              <div className="quotation-event-day">
                <time dateTime={day.date}>{bookingDate(day.date)}</time>
              </div>
              <QuotationLineItems items={charges} organizer />
              {!charges.length && !adjustments.length && !missingDetails && (
                <p className="quotation-lede">
                  No separate charges for this day.
                </p>
              )}
              {adjustments.map(adjustment)}
              {editable && (
                <div className="quote-controls">
                  {addButton(day.id, label)}
                  {onEditDay && (
                    <Button
                      variant="plain"
                      size="small"
                      icon="edit"
                      aria-label={`Edit day: ${label}`}
                      onClick={() => onEditDay(day.id)}
                    >
                      Edit day
                    </Button>
                  )}
                </div>
              )}
            </QuotationDay>
          );
        })}
        {removed.length > 0 && (
          <section className="quote-removed">
            <h3>Removed event days</h3>
            <p role="alert">
              Move or remove these adjustments before saving or sending.
            </p>
            {removed.map(adjustment)}
          </section>
        )}
        {(scope.requestedVenue || !!scope.requestedServices?.length) && (
          <section className="quote-arrangements" aria-label="Original request">
            <h2>Original request</h2>
            <dl className="quotation-event-scope">
              {scope.requestedVenue && (
                <div>
                  <dt>Requested venue</dt>
                  <dd>{scope.requestedVenue}</dd>
                </div>
              )}
              {!!scope.requestedServices?.length && (
                <div>
                  <dt>Requested services</dt>
                  <dd>
                    {scope.requestedServices.map(({ name }) => name).join(", ")}
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}
        {options}
      </section>
      <section className="quote-bill" aria-labelledby={`${id}-whole`}>
        <header className="quote-section-heading">
          <h2 id={`${id}-whole`} tabIndex={-1}>
            One-time charges
          </h2>
          {hasDayCharges &&
            (base > 0 ||
              bookingItems.length + bookingAdjustments.length > 0) && (
              <strong>{bookingSubtotal ?? "Incomplete"}</strong>
            )}
        </header>
        <div className="quote-ledger">
          <QuotationLineItems
            items={bookingItems}
            scope={scope}
            baseAmountMinor={base}
            organizer
            booking
          />
          {bookingAdjustments.map(adjustment)}
        </div>
        {editable && addButton(null, "Whole booking")}
        <div className="quote-balance">
          <div className="quote-line quote-total">
            <span className="quote-total-label">
              <strong>Quote total</strong>
              {badge}
            </span>
            <output aria-live="polite">
              {incomplete ? "Incomplete" : formatPesosFromMinor(total)}
            </output>
          </div>
          {total < 0 || total > MAX_QUOTATION_AMOUNT_MINOR ? (
            <p className="quotation-negative-warn" role="alert">
              {total < 0
                ? "Discounts exceed the charges. Reduce a discount."
                : "The total exceeds the maximum quotation amount."}
            </p>
          ) : scope.budget ? (
            <p className="quotation-lede">
              {incomplete
                ? `Budget: ${scope.budget}`
                : quoteBudget(scope.budget, total)}
            </p>
          ) : null}
        </div>
        {editable && !canAdd && (
          <p className="quotation-lede">
            Item limit reached. Remove an item to add another.
          </p>
        )}
        {children}
        {actions && <div className="quote-bill-actions">{actions}</div>}
      </section>
      {editing && (
        <QuotationAdjustmentDialog
          line={editing}
          multipleDays={modern}
          original={manualItems.find(({ id }) => id === editing.id)}
          days={days}
          total={total}
          incomplete={incomplete}
          onClose={close}
          onSave={save}
          onRemove={() => remove(editing)}
        />
      )}
    </div>
  );
}
