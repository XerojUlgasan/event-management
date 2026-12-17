import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import type {
  QuotationItem,
  QuotationReviewItem,
} from "@event-management/contracts/quotations";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";
import { formatEnPh } from "../../lib/utils/formatting/dates";
import {
  bookingHoursLabel,
  formatPesosFromMinor,
  formatSignedPesosFromMinor,
} from "../../lib/utils/formatting/money";
import {
  quotationBookingItems,
  quotationSubtotal,
  quotationItemAmount,
  quotationItemsForDay,
  quotationServicePricingLabel,
} from "../../lib/data/quotations/quote-arrangements";
import { QuotationDay } from "./QuotationDay";

type QuotationLine = QuotationItem | QuotationReviewItem;

export function quoteDayLabel(index: number) {
  return `Day ${index + 1}`;
}

export function QuotationItemDay({
  scope,
  eventDayId,
  eventDayIds,
}: {
  scope?: EventScope | null;
  eventDayId?: string | null;
  eventDayIds?: string[];
}) {
  if (!scope) return null;

  const ids = eventDayIds ?? (eventDayId ? [eventDayId] : []);

  if (!ids.length)
    return eventDayIds ? (
      <span className="quotation-item-note">Whole booking</span>
    ) : null;

  return (
    <span className="quotation-item-note">
      {ids
        .map((id) => {
          const index = scope.days.findIndex((day) => day.id === id);

          if (index < 0) return "Removed event day";

          return quoteDayLabel(index);
        })
        .join(", ")}
    </span>
  );
}

function eventTime(value: string | null, zone: string) {
  if (!value) return null;

  return formatEnPh(new Date(value), {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: zone,
  });
}

export function quotationDayTime(
  { startsAt, endsAt, date, endDate }: EventScope["days"][number],
  zone: string,
) {
  const start = eventTime(startsAt, zone);
  let end = eventTime(endsAt, zone);

  if (end && endDate && endDate !== date)
    end = `${end} (${bookingDate(endDate)})`;

  const time =
    start && end
      ? `${start} – ${end}`
      : start
        ? `Starts ${start}`
        : end
          ? `Ends ${end}`
          : null;

  return time ?? "Time not provided";
}

function itemNote(
  line: QuotationLine,
  organizer: boolean,
  scope?: EventScope | null,
) {
  if ("addon" in line && line.addon) {
    if (line.addon.requiresRemoval === "included")
      return "Remove this add-on. The package now includes it.";

    if (line.addon.requiresRemoval === "archived")
      return "Remove this archived add-on.";

    return bookingHoursLabel(line.addon.totalHours ?? null);
  }

  if (line.type === "service")
    return organizer
      ? bookingHoursLabel(line.pricing.totalHours)
      : quotationServicePricingLabel(line.pricing);

  if (line.type === "package")
    return scope?.services.length
      ? `Includes ${scope.services.join(", ")}`
      : "Package";

  return null;
}

export function QuotationLineItems({
  items,
  baseAmountMinor = 0,
  scope,
  organizer = false,
  booking = false,
}: {
  items: QuotationLine[];
  baseAmountMinor?: number;
  scope?: EventScope | null;
  organizer?: boolean;
  booking?: boolean;
}) {
  if (!items.length && baseAmountMinor === 0) return null;

  return (
    <div className="quotation-summary-lines">
      {baseAmountMinor > 0 && (
        <div className="quotation-summary-line">
          <div>{scope?.packageName ?? "Package base"}</div>
          <strong>{formatPesosFromMinor(baseAmountMinor)}</strong>
        </div>
      )}
      {items.map((item) => {
        const note = itemNote(item, organizer, scope);
        const priced =
          item.amountMinor !== null &&
          !("addon" in item && item.addon?.requiresRemoval);
        const calculated = item.type && item.type !== "adjustment";

        return (
          <div className="quotation-summary-line" key={item.id}>
            <div>
              {item.description || "Untitled adjustment"}
              {note && <span className="quotation-item-note">{note}</span>}
              {booking && <BookingCoverage scope={scope} item={item} />}
            </div>
            <strong
              className={
                item.direction === "deduct"
                  ? "quotation-amount-deduct"
                  : undefined
              }
            >
              {!priced
                ? "Incomplete"
                : calculated
                  ? formatPesosFromMinor(quotationItemAmount(item))
                  : formatSignedPesosFromMinor(quotationItemAmount(item))}
            </strong>
          </div>
        );
      })}
    </div>
  );
}

export function BookingCoverage({
  scope,
  item,
}: {
  scope?: EventScope | null;
  item: { eventDayId?: string | null; eventDayIds?: string[] };
}) {
  const ids = item.eventDayIds ?? (item.eventDayId ? [item.eventDayId] : []);

  if (
    !ids.length ||
    (scope?.days.every((day) => ids.includes(day.id)) &&
      ids.length === scope.days.length)
  )
    return null;

  return <QuotationItemDay scope={scope} eventDayIds={ids} />;
}

export function QuotationBreakdown({
  scope,
  items,
  baseAmountMinor,
  organizer = false,
}: {
  scope?: EventScope | null;
  items: QuotationLine[];
  baseAmountMinor: number;
  organizer?: boolean;
}) {
  const bookingItems = quotationBookingItems(items, scope);
  const subtotal = quotationSubtotal(bookingItems, baseAmountMinor);

  return (
    <div className="quotation-breakdown">
      {scope && (
        <QuotationEventScope
          scope={scope}
          items={items}
          organizer={organizer}
          baseAmountMinor={baseAmountMinor}
        />
      )}
      {(bookingItems.length > 0 || baseAmountMinor > 0) && (
        <section className="quote-booking">
          <header className="quote-section-heading">
            <h3>One-time charges</h3>
            {bookingItems.length < items.length && (
              <strong>{subtotal ?? "Incomplete"}</strong>
            )}
          </header>
          <QuotationLineItems
            items={bookingItems}
            baseAmountMinor={baseAmountMinor}
            scope={scope}
            organizer={organizer}
            booking
          />
        </section>
      )}
    </div>
  );
}

export function QuotationEventScope({
  scope,
  items = [],
  organizer = false,
  baseAmountMinor = 0,
}: {
  scope: EventScope;
  items?: QuotationLine[];
  organizer?: boolean;
  baseAmountMinor?: number;
}) {
  const packageLine = items.find((item) => item.type === "package");

  const rows = [
    [
      "Package",
      baseAmountMinor || packageLine?.description === scope.packageName
        ? null
        : scope.packageName,
    ],
    [
      "Agreed package",
      scope.agreedPackageName !== scope.packageName
        ? scope.agreedPackageName
        : null,
    ],
    ["Budget", scope.budget],
    ["Included services", packageLine ? null : scope.services.join(", ")],
    ["Requested venue", scope.requestedVenue],
    [
      "Requested services",
      scope.requestedServices?.map(({ name }) => name).join(", "),
    ],
    ["Commitments", scope.commitments],
    ["Quote terms", scope.terms],
  ];

  return (
    <>
      <dl className="quotation-event-scope">
        <div className="quote-event-facts">
          <dt>Event</dt>
          <dd>{scope.eventType}</dd>
          {scope.guestCount != null && (
            <>
              <dt>Guests</dt>
              <dd>
                {scope.guestCount.toLocaleString("en-PH")}{" "}
                {scope.guestCount === 1 ? "guest" : "guests"}
              </dd>
            </>
          )}
          {scope.days.length > 0 && (
            <>
              <dt>Time zone</dt>
              <dd>{scope.timeZone}</dd>
            </>
          )}
        </div>
        {scope.days.length === 0 && (
          <div>
            <dt>Event dates</dt>
            <dd>Open</dd>
          </div>
        )}
        {rows
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      {scope.days.length > 0 && (
        <section className="quote-days" aria-label="Event days">
          {scope.days.map((day, index) => {
            const dayItems = quotationItemsForDay(items, day.id);

            const venueBilled = dayItems.some(
              (item) =>
                item.type === "venue" && item.description === day.venueName,
            );

            const venue = [!venueBilled && day.venueName, day.venueDetails]
              .filter(Boolean)
              .join(" · ");

            const scheduled = day.services.filter(
              (service) =>
                !dayItems.some(
                  (item) =>
                    item.type === "service" &&
                    item.catalogItemId === service.serviceId &&
                    item.description === service.name &&
                    item.pricing.totalHours === service.hours,
                ),
            );

            return (
              <QuotationDay
                key={day.id}
                label={quoteDayLabel(index)}
                time={quotationDayTime(day, scope.timeZone)}
                items={dayItems}
              >
                <div className="quotation-event-day">
                  <time dateTime={day.date}>{bookingDate(day.date)}</time>
                  {venue && <span>{venue}</span>}
                  {day.setup && <span>Setup: {day.setup}</span>}
                  {scheduled.length > 0 && (
                    <span className="quote-scheduled">
                      {scheduled
                        .map(({ name, hours }) =>
                          hours === null ? name : `${name} (${hours} h)`,
                        )
                        .join(", ")}
                    </span>
                  )}
                </div>
                <QuotationLineItems items={dayItems} organizer={organizer} />
                {!dayItems.length && items.length > 0 && (
                  <p className="quotation-lede">
                    No separate charges for this day.
                  </p>
                )}
              </QuotationDay>
            );
          })}
        </section>
      )}
    </>
  );
}
