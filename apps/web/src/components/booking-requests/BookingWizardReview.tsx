import type { BookingDayPriceLine } from "@event-management/contracts/booking-day-price";
import { Button, Icon, type IconName } from "@event-management/ui";
import type { InquiryDraft } from "../../lib/services/salikha/storefront-intent";
import { formatEnPh } from "../../lib/utils/formatting/dates";
import { VenueArrangementSummary } from "./VenueArrangementFields";
import { Engraving } from "../salikha/Engraving";
import {
  scheduleLabel,
  scheduleTimeLabel,
  type Day,
} from "./BookingWizardSchedule";
import {
  hoursLabel,
  moneyLabel,
  venueChangeMessage,
  type BookingWizardDay,
} from "./booking-wizard-day";
import "../../styles/booking-requests/booking-wizard-review.css";

function ReceiptLine({
  icon,
  name,
  detail,
  note,
  price,
  extra,
}: {
  icon: IconName;
  name: string;
  detail?: string | null;
  note?: string;
  price: string;
  extra?: boolean;
}) {
  return (
    <div className="wizard-price-line" data-extra={extra || undefined}>
      <Icon name={icon} size={extra ? 15 : 17} />
      <div>
        <span>{name}</span>
        {detail && <small>{detail}</small>}
        {note && <p>{note}</p>}
      </div>
      {price === "Included" ? (
        <span className="choice-included">
          <Icon name="check" size={15} />
          Included
        </span>
      ) : (
        <strong>{price}</strong>
      )}
    </div>
  );
}

function PriceLine({
  line,
  model,
}: {
  line: BookingDayPriceLine;
  model: BookingWizardDay;
}) {
  const {
    name,
    source,
    sourceId,
    part,
    quantity,
    unitRateMinor,
    included,
    amountMinor,
  } = line;
  const { pkg, normalized } = model;
  const price = included ? "Included" : moneyLabel(amountMinor);

  if (part !== "base") {
    const label =
      source === "service" && part !== "item"
        ? part === "guests"
          ? "Extra guests"
          : "Extra hours"
        : name;

    return (
      <ReceiptLine
        extra
        icon={part === "guests" ? "users" : part === "item" ? "plus" : "clock"}
        name={`${label} × ${quantity}${unitRateMinor == null ? "" : " · " + moneyLabel(unitRateMinor) + " each"}`}
        price={price}
      />
    );
  }

  if (source === "package" && pkg) {
    const detail = [
      `${pkg.includedGuests} guests`,
      pkg.durationMinutes != null && hoursLabel(pkg.durationMinutes),
    ]
      .filter(Boolean)
      .join(" · ");

    return (
      <ReceiptLine
        icon="box"
        name={name}
        detail={detail + " included"}
        price={price}
      />
    );
  }

  if (source === "venue") {
    return (
      <ReceiptLine
        icon="location"
        name={name}
        detail={
          normalized.venueMinutes != null
            ? hoursLabel(normalized.venueMinutes) + " at this venue"
            : model.venueItem?.location
        }
        price={price}
      />
    );
  }

  const service = model.services.find(({ item }) => item.id === sourceId);

  const request = normalized.services.find(
    ({ serviceId }) => serviceId === sourceId,
  );

  const detail = [
    request?.requestedPax != null && `${request.requestedPax} guests`,
    request?.requestedHours != null && hoursLabel(request.requestedHours * 60),
    !included &&
      service?.terms.pricingMode === "rate" &&
      unitRateMinor != null &&
      `${moneyLabel(unitRateMinor)} per ${service.terms.rateUnit === "hour" ? "hour" : "guest"}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <ReceiptLine
      icon="spark"
      name={name}
      price={price}
      detail={detail}
      note={service?.entry.notes}
    />
  );
}

function ReviewDate({
  day,
  fallback,
  guests,
  number,
}: {
  day: Day;
  fallback: string;
  guests: string | number;
  number?: number;
}) {
  const complete = scheduleLabel(day) !== "Schedule incomplete";
  const date = new Date(day.startDate + "T00:00:00Z");

  return (
    <>
      {complete && (
        <span className="wizard-calendar-tile" aria-hidden="true">
          <small>{formatEnPh(date, { month: "short", timeZone: "UTC" })}</small>
          {date.getUTCDate()}
        </span>
      )}
      <div>
        <h4>
          {number && `Day ${number} · `}
          {complete
            ? formatEnPh(date, { dateStyle: "long", timeZone: "UTC" })
            : fallback || "Schedule incomplete"}
        </h4>
        <p>
          {complete && scheduleTimeLabel(day)}
          {complete && guests && " · "}
          {guests && <span>{guests} guests</span>}
        </p>
      </div>
    </>
  );
}

export function BookingWizardReview({
  draft,
  models,
  schedule,
  total,
  readOnly,
  onEdit,
}: {
  draft: InquiryDraft;
  models: BookingWizardDay[];
  schedule: Day[];
  total: number | null;
  readOnly?: boolean;
  onEdit?: (step: number, index?: number) => void;
}) {
  const { fields, days } = draft;
  const multiple = days.length > 1;

  const edit = (label: string, step: number, index?: number) =>
    onEdit && (
      <Button
        variant="plain"
        icon={step === 2 ? "calendar" : "edit"}
        size="icon"
        title={label}
        aria-label={label}
        onClick={() => onEdit(step, index)}
      />
    );

  return (
    <div className="wizard-review">
      {readOnly && (
        <p role="status">
          Submit again to check whether your previous attempt went through.
        </p>
      )}
      <section className="wizard-receipt" aria-label="Booking estimate">
        <header className="wizard-review-heading">
          <Engraving className="wizard-engraving" />
          <div>
            <h3>{fields.eventType}</h3>
            <p>
              {fields.contactName} · {fields.phoneNumber}
            </p>
            {fields.budget && <p>Budget · {fields.budget}</p>}
            {fields.details && <p>{fields.details}</p>}
          </div>
          {edit("Edit event details", 0)}
        </header>
        {multiple && (
          <div className="wizard-review-heading wizard-review-count">
            <h4>{days.length} event days</h4>
            {edit("Edit number of event days", 1)}
          </div>
        )}
        {days.map((day, index) => {
          const model = models[index];
          const { estimate, pkg, venueItem, normalized } = model;
          const lines = estimate?.lines ?? [];

          return (
            <article key={day.id}>
              <div className="wizard-review-date">
                <ReviewDate
                  day={schedule[index]}
                  fallback={day.date}
                  guests={normalized.guestCount ?? day.guestCount}
                  number={multiple ? index + 1 : undefined}
                />
                {edit(`Edit schedule for day ${index + 1}`, 2, index)}
              </div>
              {day.notes && <p className="wizard-day-note">{day.notes}</p>}
              <div className="wizard-review-heading">
                <h4>Selections and extras</h4>
                {edit(`Edit selections for day ${index + 1}`, 3, index)}
              </div>
              {lines
                .filter((line) => line.source !== "service")
                .map((line) => (
                  <PriceLine key={line.key} line={line} model={model} />
                ))}
              <VenueArrangementSummary
                kind={day.selections.venueKind}
                customerVenue={day.selections.customerVenue}
              />
              {pkg &&
                !normalized.venueId &&
                (!day.selections.venueKind ||
                  day.selections.venueKind === "none") && (
                  <ReceiptLine
                    icon="location"
                    name="No venue"
                    price="Package price unchanged"
                  />
                )}
              {day.selections.venueKind === "included" &&
                normalized.venueId && (
                  <ReceiptLine
                    icon="location"
                    name={venueItem?.name ?? "Package venue"}
                    detail={venueItem?.location}
                    price="Included"
                  />
                )}
              {lines
                .filter((line) => line.source === "service")
                .map((line) => (
                  <PriceLine key={line.key} line={line} model={model} />
                ))}
              {!lines.length &&
                [
                  day.selections.package,
                  day.selections.venue,
                  ...day.selections.services,
                ].map(
                  (entry) =>
                    entry && (
                      <ReceiptLine
                        key={entry.id}
                        name={entry.name}
                        price="Price on request"
                        icon="info"
                      />
                    ),
                )}
              {pkg?.venueId &&
                day.selections.venueKind === "separate" &&
                normalized.venueId && <p>{venueChangeMessage}</p>}
              {multiple && (
                <div className="wizard-day-estimate">
                  <strong>Day {index + 1} estimate</strong>
                  <strong>{moneyLabel(estimate?.totalMinor ?? null)}</strong>
                </div>
              )}
            </article>
          );
        })}
        <div className="wizard-perforation" />
        <div className="wizard-grand-estimate">
          <strong>Estimated total</strong>
          <strong>{moneyLabel(total)}</strong>
        </div>
      </section>
      <p className="wizard-review-terms">
        <Icon name="info" size={16} />
        The organizer will check availability and send a quote with the final
        price. Your request doesn’t reserve a date.
      </p>
    </div>
  );
}
