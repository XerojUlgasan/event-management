import { useEffect, useId, useState, type ReactNode } from "react";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import {
  MAX_QUOTATION_AMOUNT_MINOR,
  MAX_QUOTATION_ITEMS,
  type QuotationItem,
} from "@event-management/contracts/quotations";
import {
  Badge,
  Button,
  CatalogThumbnail,
  Icon,
  Input,
} from "@event-management/ui";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { listAdminOrganizerCatalog } from "../../lib/data/catalog/organizer-catalog";
import {
  quotationItemAmount,
  quotationServicePricingLabel,
  quoteBudget,
  quoteDayItems,
  type QuoteAdjustment,
} from "../../lib/data/quotations/quote-arrangements";
import {
  bookingHoursLabel,
  formatPesosFromMinor,
  formatSignedPesosFromMinor,
} from "../../lib/utils/formatting/money";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";
import { QuotationAdjustmentDialog } from "./QuotationAdjustmentDialog";
import {
  QuotationItemDay,
  quotationDayTime,
  quoteDayLabel,
} from "./QuotationEventScope";

export function InquiryQuoteLayout({
  scope,
  dayBlockers,
  organizerSlug,
  base,
  addonItems,
  manualItems,
  total,
  incomplete,
  editable,
  badge,
  children,
  actions,
  onEditDay,
  onEditing,
  onAdjustments,
  repriceItems,
  repricableItemIds,
  modern,
  onReprice,
}: {
  scope: EventScope;
  dayBlockers?: Record<string, string>;
  organizerSlug: string;
  base: number;
  addonItems: QuotationItem[];
  manualItems: QuoteAdjustment[];
  total: number;
  incomplete: boolean;
  editable: boolean;
  badge: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  onEditDay?: (dayId?: string) => void;
  onEditing: (editing: boolean) => void;
  onAdjustments: (items: QuoteAdjustment[]) => void;
  repriceItems: string[];
  repricableItemIds: string[];
  modern: boolean;
  onReprice: (id: string, selected: boolean) => void;
}) {
  const { days } = scope;
  const id = useId();

  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(days[0] ? [days[0].id] : []),
  );

  const [editing, setEditing] = useState<QuoteAdjustment>();
  const [photos, setPhotos] = useState<ReadonlyMap<string, string>>();

  const hasVenues = days.some((day) => day.venueId);

  const allExpanded = days.every((day) => expanded.has(day.id));

  const dayIds = new Set(days.map((day) => day.id));

  const whole = manualItems.filter((item) => item.eventDayIds.length === 0);

  const shared = manualItems.filter(
    (item) =>
      item.eventDayIds.length > 1 &&
      item.eventDayIds.every((dayId) => dayIds.has(dayId)),
  );

  const removed = manualItems.filter((item) =>
    item.eventDayIds.some((dayId) => !dayIds.has(dayId)),
  );

  const canAdd = manualItems.length + addonItems.length < MAX_QUOTATION_ITEMS;

  const dayTotals = days.flatMap((day) => {
    const items = quoteDayItems(manualItems, day.id).filter(
      (item) => item.eventDayIds.length === 1,
    );

    return items.length
      ? [
          {
            day,
            amount: items.reduce(
              (sum, item) => sum + quotationItemAmount(item),
              0,
            ),
          },
        ]
      : [];
  });

  useEffect(() => {
    if (!hasVenues) return;

    let active = true;

    void listAdminOrganizerCatalog(organizerSlug)
      .then(({ items }) => {
        if (active)
          setPhotos(
            new Map(
              items.flatMap((item) =>
                item.collection === "venues" && item.imageUrl
                  ? [[item.id, catalogMediaSrc(item.imageUrl)]]
                  : [],
              ),
            ),
          );
      })
      .catch(() => {
        // A missing catalog picture does not prevent reviewing the arrangements.
      });

    return () => {
      active = false;
    };
  }, [hasVenues, organizerSlug]);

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

    if (item.eventDayIds.length)
      setExpanded(new Set([...expanded, ...item.eventDayIds]));

    close();
    restoreFocus(`${id}-item-${item.id}`);
  }

  function remove(item: QuoteAdjustment) {
    onAdjustments(manualItems.filter((existing) => existing.id !== item.id));
    close();
    restoreFocus(
      `${id}-add-${item.eventDayIds.find((dayId) => dayIds.has(dayId)) ?? "whole"}`,
    );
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
          {item.eventDayIds.length > 1 && <small>Charged once</small>}
          {item.eventDayIds.length > 1 && (
            <QuotationItemDay scope={scope} eventDayIds={item.eventDayIds} />
          )}
        </span>
        <strong
          className={
            item.direction === "deduct" ? "quotation-amount-deduct" : undefined
          }
        >
          {formatSignedPesosFromMinor(quotationItemAmount(item))}
        </strong>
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
      </div>
    );
  }

  return (
    <div className="quote-layout">
      <section className="quote-days" aria-labelledby={`${id}-days`}>
        <header className="quote-section-heading">
          <h2 id={`${id}-days`}>Event days</h2>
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
          const open = expanded.has(day.id);
          const label = quoteDayLabel(day, index);

          const items = quoteDayItems(manualItems, day.id).filter(
            (item) => item.eventDayIds.length === 1,
          );

          const subtotal = dayTotals.find(
            (entry) => entry.day.id === day.id,
          )?.amount;

          const detailsId = `${id}-day-${day.id}`;
          const photo = day.venueId && photos?.get(day.venueId);
          const venue = day.venueName || day.venueDetails;
          const missingDetails =
            dayBlockers?.[day.id] ??
            (!dayBlockers && (!day.startsAt || !day.endsAt)
              ? "Enter the event times."
              : null);

          return (
            <section className="quote-day" key={day.id}>
              <h3>
                <Button
                  variant="plain"
                  className="quote-day-toggle"
                  aria-expanded={open}
                  aria-controls={detailsId}
                  onClick={() => {
                    const next = new Set(expanded);

                    if (open) next.delete(day.id);
                    else next.add(day.id);

                    setExpanded(next);
                  }}
                >
                  <Icon name="chevron" size={16} />
                  <span>
                    <strong>{label}</strong>
                    <small>{quotationDayTime(day, scope.timeZone)}</small>
                  </span>
                  {subtotal !== undefined && (!open || items.length > 1) ? (
                    <small className="quote-day-amount">
                      {formatSignedPesosFromMinor(subtotal)}
                    </small>
                  ) : (
                    items.length === 0 &&
                    missingDetails && (
                      <Badge className="quote-day-status" tone="warning">
                        Incomplete
                      </Badge>
                    )
                  )}
                </Button>
              </h3>
              <div className="quote-day-details" id={detailsId} hidden={!open}>
                {(venue || photo || day.services.length > 0 || day.setup) && (
                  <div className="quote-arrangement">
                    {photo ? (
                      <CatalogThumbnail src={photo} />
                    ) : (
                      <span className="quote-arrangement-placeholder">
                        <Icon name="calendar" size={20} />
                      </span>
                    )}
                    <div>
                      {venue && <strong>{venue}</strong>}
                      {day.venueName && day.venueDetails && (
                        <p>{day.venueDetails}</p>
                      )}
                      {day.services.length > 0 && (
                        <p>
                          {day.services
                            .map((service) =>
                              service.hours == null
                                ? service.name
                                : `${service.name} · ${bookingHoursLabel(service.hours)}`,
                            )
                            .join(", ")}
                        </p>
                      )}
                      {day.setup && <p>Setup: {day.setup}</p>}
                    </div>
                  </div>
                )}
                {items.map(adjustment)}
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
              </div>
            </section>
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
      </section>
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
      <section className="quote-bill" aria-labelledby={`${id}-whole`}>
        <header className="quote-section-heading">
          <h2 id={`${id}-whole`} tabIndex={-1}>
            Whole booking
          </h2>
          {badge}
        </header>
        <p className="quotation-lede">
          Shared prices apply once across all days.
        </p>
        <div className="quote-ledger">
          {scope.packageName && base > 0 && (
            <div className="quote-line">
              <span>
                {scope.packageName}
                {scope.services.length > 0 && (
                  <small>{scope.services.join(", ")}</small>
                )}
              </span>
              <strong>{formatPesosFromMinor(base)}</strong>
            </div>
          )}
          {addonItems.map((item) => (
            <div className="quote-line" key={item.id}>
              <span>
                {item.description}
                {item.type === "package" && scope.services.length > 0 && (
                  <small>Includes {scope.services.join(", ")}</small>
                )}
                <small>
                  {item.type === "service"
                    ? quotationServicePricingLabel(item.pricing)
                    : item.addon
                      ? bookingHoursLabel(item.addon.totalHours ?? null)
                      : null}
                </small>
                <QuotationItemDay
                  scope={scope}
                  eventDayIds={item.eventDayIds ?? []}
                />
                {item.addon?.requiresRemoval && (
                  <small>
                    {item.addon?.requiresRemoval === "archived"
                      ? "Archived service · remove from booking"
                      : "Included in the package · remove from booking"}
                  </small>
                )}
                {editable && repricableItemIds.includes(item.id) && (
                  <label>
                    <Input
                      variant="plain"
                      type="checkbox"
                      checked={repriceItems.includes(item.id)}
                      onChange={(event) =>
                        onReprice(item.id, event.target.checked)
                      }
                    />{" "}
                    Use current catalog price
                  </label>
                )}
              </span>
              <strong>
                {item.amountMinor === null || item.addon?.requiresRemoval
                  ? "Incomplete"
                  : formatPesosFromMinor(item.amountMinor)}
              </strong>
            </div>
          ))}
          {whole.map(adjustment)}
          {shared.map(adjustment)}
        </div>
        {editable && addButton(null, "Whole booking")}
        {dayTotals.length > 0 && (
          <div className="quote-ledger quote-day-totals">
            {dayTotals.map(({ day, amount }) => (
              <div className="quote-line" key={day.id}>
                <span>{bookingDate(day.date)} adjustments</span>
                <strong>{formatSignedPesosFromMinor(amount)}</strong>
              </div>
            ))}
          </div>
        )}
        <div className="quote-balance">
          <div className="quote-line quote-total">
            <strong>Quote total</strong>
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
          ) : (
            <p className="quotation-lede">
              {incomplete
                ? `Budget: ${scope.budget ?? "Not set"}`
                : quoteBudget(scope.budget, total)}
            </p>
          )}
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
