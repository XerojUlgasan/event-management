import { useEffect, useMemo, useState } from "react";
import { Button, Icon } from "@event-management/ui";
import { canvasServiceIds } from "@event-management/contracts/catalog-canvas";
import { formatPhilippineMobileStorage } from "@event-management/contracts/philippine-mobile";
import { getPackage } from "../../lib/data/catalog/packages";
import { bookingDateLabel } from "../../lib/utils/booking-requests/booking-dates";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import { bookingDayEstimate } from "../../lib/services/booking-requests/booking-estimate";
import {
  inquiryChoices,
  inquiryCollections,
  normalizeBookingMobile,
  type InquiryDay,
  type InquiryFields,
} from "../../lib/services/salikha/storefront-intent";
import { formatPesosFromMinor } from "../../lib/utils/formatting/money";
import { InquiryOffering } from "./StorefrontInquirySelections";

export function BookingWorkflowReview({
  days,
  fields,
  items,
  packageDetails,
  locked,
  onEdit,
}: {
  days: InquiryDay[];
  fields: InquiryFields;
  items: readonly StorefrontListing[];
  packageDetails: Map<string, Promise<ReadonlySet<string>>>;
  locked: boolean;
  onEdit: (
    target: "details" | "extras" | "dates" | "contact",
    id?: string,
  ) => void;
}) {
  const listings = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  );

  const [inclusions, setInclusions] = useState(
    new Map<string, ReadonlySet<string>>(),
  );
  const [checked, setChecked] = useState(new Set<string>());

  const packageIds = [
    ...new Set(
      days.flatMap(({ selections }) =>
        selections.package && selections.services.length
          ? [selections.package.id]
          : [],
      ),
    ),
  ].join(",");

  useEffect(() => {
    let active = true;

    for (const id of packageIds.split(",").filter(Boolean)) {
      let details = packageDetails.get(id);

      if (!details) {
        details = getPackage(id).then(({ sections }) =>
          canvasServiceIds(sections),
        );
        packageDetails.set(id, details);
      }

      void details
        .then(
          (included) => {
            if (active)
              setInclusions((current) => new Map(current).set(id, included));
          },
          () => {
            if (packageDetails.get(id) === details) packageDetails.delete(id);
          },
        )
        .finally(() => {
          if (active) setChecked((current) => new Set(current).add(id));
        });
    }

    return () => {
      active = false;
    };
  }, [packageIds, packageDetails]);

  const estimates = days.map(({ selections }) =>
    bookingDayEstimate(selections, listings, inclusions),
  );

  const total = estimates.reduce((amount, day) => amount + day.amount, 0);

  const safeTotal = Number.isSafeInteger(total);

  const pending = !safeTotal || estimates.some((day) => day.pending);

  const checkingInclusions = packageIds
    .split(",")
    .some((id) => id && !checked.has(id));

  const shared =
    days.length < 2
      ? []
      : inquiryCollections.flatMap((category) =>
          inquiryChoices(days[0].selections, category)
            .filter(({ id }) =>
              days.every(({ selections }) =>
                inquiryChoices(selections, category).some(
                  (item) => item.id === id,
                ),
              ),
            )
            .map((item) => ({ item, category })),
        );

  const sharedIds = new Set(shared.map(({ item }) => item.id));

  return (
    <section className="booking-flow-review">
      <div className="booking-flow-line">
        <div>
          <strong>{fields.eventType}</strong>
          <p className="salikha-note">
            {days.map(({ date }) => bookingDateLabel(date)).join(" · ")}
          </p>
        </div>
        {!locked && (
          <Button variant="link" onClick={() => onEdit("dates")}>
            Edit dates
          </Button>
        )}
      </div>
      {shared.length > 0 && (
        <section className="booking-flow-shared">
          <strong>On all {days.length} days</strong>
          {shared.map(({ item, category }) => (
            <div className="salikha-inquiry-display-item" key={item.id}>
              <InquiryOffering
                item={item}
                collection={category}
                listing={listings.get(item.id)}
                showPrice={false}
              />
            </div>
          ))}
        </section>
      )}
      {days.map((day, index) => {
        const { amount, lines, pending: quotePending } = estimates[index];

        const different = lines.filter(({ id }) => !sharedIds.has(id));

        return (
          <details className="booking-flow-disclosure" key={day.id}>
            <summary>
              <span>
                <strong>{bookingDateLabel(day.date)}</strong>
                <small>Day {index + 1}</small>
              </span>
              <span>
                {different.map(({ name }) => name).join(", ") ||
                  (day.guestCount
                    ? `${day.guestCount} guests`
                    : "View day details")}
              </span>
              <span className="booking-flow-amount">
                {amount > 0 && formatPesosFromMinor(amount)}
                {quotePending && <small>Quote pending</small>}
              </span>
              <Icon name="chevron" size={16} />
            </summary>
            <div className="booking-flow-disclosure-content">
              {(day.guestCount || day.startTime) && (
                <p>
                  {[
                    day.guestCount && `${day.guestCount} guests`,
                    day.startTime && `${day.startTime} (${fields.timeZone})`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              {day.notes && <p>{day.notes}</p>}
              {lines.map((line) => {
                const service = day.selections.services.find(
                  ({ id }) => id === line.id,
                );

                return (
                  <div className="booking-flow-line" key={line.id}>
                    <span>
                      {line.name}
                      {service?.requestedHours && (
                        <small>{service.requestedHours} hr</small>
                      )}
                      {service?.notes && <small>{service.notes}</small>}
                    </span>
                    <strong>
                      {line.included
                        ? "Included in package"
                        : line.amount == null
                          ? "Price on request"
                          : formatPesosFromMinor(line.amount)}
                    </strong>
                  </div>
                );
              })}
              {!locked && (
                <div className="booking-flow-line">
                  <Button
                    variant="link"
                    onClick={() => onEdit("details", day.id)}
                  >
                    Edit day details
                  </Button>
                  <Button
                    variant="link"
                    onClick={() => onEdit("extras", day.id)}
                  >
                    Edit extras
                  </Button>
                </div>
              )}
            </div>
          </details>
        );
      })}
      <details className="booking-flow-disclosure booking-flow-contact">
        <summary>
          <strong>Contact</strong>
          <span>{fields.contactName}</span>
          <Icon name="chevron" size={16} />
        </summary>
        <div className="booking-flow-disclosure-content">
          <p>
            {formatPhilippineMobileStorage(
              normalizeBookingMobile(fields.phoneNumber),
            ) || fields.phoneNumber}
          </p>
          {fields.budget && <p>Budget: {fields.budget}</p>}
          {fields.details && <p>{fields.details}</p>}
          {!locked && (
            <Button variant="link" onClick={() => onEdit("contact")}>
              Edit booking information
            </Button>
          )}
        </div>
      </details>
      <div className="booking-flow-estimate">
        <div className="booking-flow-line">
          <strong>
            {pending && total && safeTotal
              ? "Priced items subtotal"
              : "Estimated total"}
          </strong>
          <strong className="booking-flow-total">
            {!safeTotal || (pending && !total)
              ? "Quote pending"
              : formatPesosFromMinor(total)}
          </strong>
        </div>
        <p className="salikha-note" aria-live="polite">
          {checkingInclusions && "Checking package inclusions. "}
          {pending && "Some prices need confirmation. "}
          Your organizer will confirm pricing and availability.
        </p>
      </div>
    </section>
  );
}
