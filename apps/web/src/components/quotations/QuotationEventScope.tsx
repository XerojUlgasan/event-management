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
  quotationDirectDayId,
  quotationItemAmount,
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
  organizer = false,
}: {
  scope?: EventScope | null;
  eventDayId?: string | null;
  eventDayIds?: string[];
  organizer?: boolean;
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

          return organizer
            ? quoteDayLabel(index)
            : `${quoteDayLabel(index)} · ${bookingDate(scope.days[index].date)}`;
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
  showDate = false,
) {
  const start = eventTime(startsAt, zone);
  let end = eventTime(endsAt, zone);

  if (end && endDate && endDate !== date)
    end = `${end} (${showDate ? bookingDate(endDate) : "next day"})`;

  const time =
    start && end
      ? `${start} – ${end}`
      : start
        ? `Starts ${start}`
        : end
          ? `Ends ${end}`
          : null;

  return time ? `${time} · ${zone}` : "Time not provided";
}

function itemNote(line: QuotationLine, organizer: boolean) {
  if ("addon" in line && line.addon) {
    if (line.addon.requiresRemoval === "included")
      return "Now included in package · remove this add-on";

    if (line.addon.requiresRemoval === "archived")
      return "Service archived · remove this add-on";

    return bookingHoursLabel(line.addon.totalHours ?? null);
  }

  if (line.type === "service")
    return organizer
      ? bookingHoursLabel(line.pricing.totalHours)
      : quotationServicePricingLabel(line.pricing);

  if (line.type && line.type !== "adjustment")
    return line.type.charAt(0).toUpperCase() + line.type.slice(1);

  return line.direction === "deduct"
    ? "Takes off the total"
    : "Adds to the total";
}

export function QuotationLineItems({
  items,
  baseAmountMinor = 0,
  scope,
  organizer = false,
}: {
  items: QuotationLine[];
  baseAmountMinor?: number;
  scope?: EventScope | null;
  organizer?: boolean;
}) {
  if (!items.length && baseAmountMinor === 0) return null;

  return (
    <div className="quotation-summary-lines">
      {baseAmountMinor > 0 && (
        <div className="quotation-summary-line">
          <div>
            <b>Package base</b>
            <span className="quotation-item-note">Included</span>
          </div>
          <b>{formatPesosFromMinor(baseAmountMinor)}</b>
        </div>
      )}
      {items.map((item) => (
        <div className="quotation-summary-line" key={item.id}>
          <div>
            <b>{item.description || "Untitled adjustment"}</b>
            <span className="quotation-item-note">
              {itemNote(item, organizer)}
            </span>
            <QuotationItemDay
              scope={scope}
              eventDayId={item.eventDayId}
              eventDayIds={item.eventDayIds}
              organizer={organizer}
            />
          </div>
          <b
            className={
              item.direction === "deduct"
                ? "quotation-amount-deduct"
                : undefined
            }
          >
            {item.amountMinor === null
              ? "Incomplete"
              : formatSignedPesosFromMinor(quotationItemAmount(item))}
          </b>
        </div>
      ))}
    </div>
  );
}

export function QuotationEventScope({
  scope,
  items = [],
  organizer = false,
}: {
  scope: EventScope;
  items?: QuotationLine[];
  organizer?: boolean;
}) {
  const rows = [
    ["Guests", scope.guestCount?.toLocaleString()],
    ["Package", scope.packageName],
    [
      "Agreed package",
      scope.agreedPackageName !== scope.packageName
        ? scope.agreedPackageName
        : null,
    ],
    ["Budget", scope.budget],
    ["Included services", scope.services.join(", ")],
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
        <div>
          <dt>Event</dt>
          <dd>{scope.eventType}</dd>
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
            const dayItems = items.filter(
              (item) => quotationDirectDayId(item) === day.id,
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
                  {day.endDate && day.endDate !== day.date && (
                    <span>{quotationDayTime(day, scope.timeZone, true)}</span>
                  )}
                  {(day.venueName || day.venueDetails) && (
                    <span>
                      {[day.venueName, day.venueDetails]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                  {day.setup && <span>Setup: {day.setup}</span>}
                  {day.services.length > 0 && (
                    <span>
                      Services:{" "}
                      {day.services
                        .map(({ name, hours }) =>
                          hours === null ? name : `${name} (${hours} h)`,
                        )
                        .join(", ")}
                    </span>
                  )}
                </div>
                <QuotationLineItems
                  items={dayItems}
                  scope={scope}
                  organizer={organizer}
                />
              </QuotationDay>
            );
          })}
        </section>
      )}
    </>
  );
}
