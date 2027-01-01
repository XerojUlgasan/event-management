import { CatalogThumbnail, Icon } from "@event-management/ui";
import { useEffect, useState } from "react";
import type { BookingQuotation } from "@event-management/contracts/quotations";
import { additionalGuests } from "@event-management/contracts/booking-day-choices";
import type {
  BookingEventDay,
  BookingRequest,
} from "@event-management/contracts/booking-requests";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { getPackage } from "../../lib/data/catalog/packages";
import { getService } from "../../lib/data/catalog/services";
import { catalogPlaceholderIcons } from "../../lib/utils/formatting/catalog-icons";
import {
  formatBudget,
  formatQuotationMoney,
} from "../../lib/utils/formatting/money";
import { formatEnPhDate } from "../../lib/utils/formatting/dates";
import { VenueLocationSummary } from "../catalog/VenueLocationSummary";

export function CatalogPhoto({
  cover = false,
  id,
  kind,
}: {
  cover?: boolean;
  id: string;
  kind: "package" | "service";
}) {
  const [photo, setPhoto] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = kind === "package" ? getPackage : getService;
    // Only the artwork comes from the public catalog. Keep the submitted names.
    void load(id).then(
      ({ imageUrl }) => {
        if (active && imageUrl) setPhoto(catalogMediaSrc(imageUrl));
      },
      () => {
        // Archived entries can still be part of an older request.
      },
    );

    return () => {
      active = false;
    };
  }, [kind, id]);

  if (cover)
    return photo ? (
      <img src={photo} alt="" onError={() => setPhoto(null)} />
    ) : null;

  return photo ? (
    <CatalogThumbnail
      src={photo}
      fallbackIcon={catalogPlaceholderIcons[kind]}
    />
  ) : null;
}

type QuotedItems = BookingQuotation["days"][number]["items"];

function ServiceGroup({
  quotedServices,
  title,
  items,
  showPlanningNotes,
}: {
  title: string;
  quotedServices?: QuotedItems;
  showPlanningNotes: boolean;
  items: {
    name: string;
    serviceId: string | null;
    addPriceMinor?: number;
    requestedHours: number | null;
    requestedPax?: number | null;
    addons?: BookingEventDay["services"][number]["addons"];
    addonQuantities?: BookingEventDay["services"][number]["addonQuantities"];
    notes: string | null;
    includedPax?: number | null;
    includedMinutes?: number | null;
    allowExtraGuests?: boolean;
    allowExtraHours?: boolean;
    extraPaxRateMinor?: number | null;
    extraHourRateMinor?: number | null;
  }[];
}) {
  if (!items.length) return null;

  // Bound catalog lookups even when the request contains a long service list.
  const previewCount = 4;
  const remaining = items.length - previewCount;

  const rows = items.map(
    (
      {
        serviceId,
        name,
        addPriceMinor,
        requestedHours,
        requestedPax,
        addons,
        addonQuantities,
        notes,
        includedPax,
        includedMinutes,
        allowExtraGuests,
        allowExtraHours,
        extraPaxRateMinor,
        extraHourRateMinor,
      },
      index,
    ) => {
      const quote =
        serviceId &&
        quotedServices?.find((item) => item.serviceId === serviceId);

      const terms = (
        <>
          {includedPax != null && ` · ${includedPax} guests included`}
          {includedMinutes != null && ` · ${includedMinutes / 60} h included`}
          {allowExtraGuests !== undefined &&
            ` · Extra guests: ${allowExtraGuests ? (extraPaxRateMinor == null ? "Price on request" : `${formatQuotationMoney(extraPaxRateMinor)} per guest`) : "Not available"}`}
          {allowExtraHours !== undefined &&
            ` · Extra hours: ${allowExtraHours ? (extraHourRateMinor == null ? "Price on request" : `${formatQuotationMoney(extraHourRateMinor)} per hour`) : "Not available"}`}
        </>
      );

      return (
        <li key={`${serviceId ?? name}-${index}`}>
          {serviceId && index < previewCount && (
            <CatalogPhoto kind="service" id={serviceId} />
          )}
          <div>
            {name}
            {!!addPriceMinor &&
              !quote &&
              ` · Package option +${formatQuotationMoney(addPriceMinor)}`}
            {requestedHours != null && ` · ${requestedHours} h`}
            {requestedPax != null && ` · ${requestedPax} pax`}
            {addonQuantities?.map(({ addonId, quantity }) => {
              const item = addons?.find(({ id }) => id === addonId);

              return (
                item && (
                  <small key={addonId}>
                    {item.label} × {quantity} ·{" "}
                    {formatQuotationMoney(item.priceMinor * quantity)}
                  </small>
                )
              );
            })}
            {!quote && terms}
            {showPlanningNotes && notes && ` · ${notes}`}
            {quote && quote.description && <small>{quote.description}</small>}
            {quote &&
              (includedPax != null ||
                includedMinutes != null ||
                allowExtraGuests !== undefined ||
                allowExtraHours !== undefined) && (
                <details className="event-service-terms">
                  <summary>
                    Service terms <Icon name="chevron" size={14} />
                  </summary>
                  {terms}
                </details>
              )}
          </div>
          {quote && <strong>{formatQuotationMoney(quote.amountMinor)}</strong>}
        </li>
      );
    },
  );

  return (
    <section>
      <h3>{title}</h3>
      <ul>{rows.slice(0, previewCount)}</ul>
      {remaining > 0 && (
        <details>
          <summary>
            {remaining} more {remaining === 1 ? "service" : "services"}
            <Icon name="chevron" size={16} />
          </summary>
          <ul>{rows.slice(previewCount)}</ul>
        </details>
      )}
    </section>
  );
}

export function bookingDayVenueSummary(
  day: BookingEventDay,
  missing = "Not provided",
) {
  if (!day.venueName) return day.venueKind === "none" ? "No venue" : missing;

  if (!day.venueIsSeparate) return `${day.venueName} · included in package`;

  if (!(day.venueExcessMinutes > 0)) return day.venueName;

  const overtime = `${day.venueExcessMinutes / 60} hr overtime`;

  return day.venueIncludedMinutes == null
    ? `${day.venueName} · ${overtime}`
    : `${day.venueName} · ${day.venueIncludedMinutes / 60} hr included + ${overtime}`;
}

export function bookingDayGuestSummary({
  guestCount,
  packageMaxGuests,
}: BookingEventDay) {
  if (guestCount == null) return "Not provided";

  const total = guestCount.toLocaleString("en-PH");
  const extra =
    packageMaxGuests == null
      ? 0
      : additionalGuests(guestCount, packageMaxGuests);

  return extra
    ? `${total} (${packageMaxGuests?.toLocaleString("en-PH")} included + ${extra.toLocaleString("en-PH")} additional)`
    : total;
}

export function BookingDayServices({
  quotedServices,
  showPackage = true,
  day,
  showPlanningNotes = false,
}: {
  day: BookingEventDay;
  showPackage?: boolean;
  quotedServices?: QuotedItems;
  showPlanningNotes?: boolean;
}) {
  if (!day.packageName && !day.services.length) return null;

  const included = day.services.filter(
    (service) => service.included && !service.addPriceMinor,
  );

  const requested = day.services.filter(
    (service) => !service.included || !!service.addPriceMinor,
  );

  return (
    <div className="booking-overview-services">
      {showPackage && day.packageName && (
        <div className="booking-overview-package">
          {day.packageId && (
            <CatalogPhoto
              key={day.packageId}
              kind="package"
              id={day.packageId}
            />
          )}
          <div>
            <h3>Package</h3>
            <p>{day.packageName}</p>
            {day.packageAddons
              ?.filter(({ unit }) => unit !== "guest")
              .map(({ id, label, quantity }) => (
                <p key={id}>
                  {label} × {quantity}
                </p>
              ))}
          </div>
        </div>
      )}
      <ServiceGroup
        title="Included services"
        items={included}
        showPlanningNotes={showPlanningNotes}
      />
      <ServiceGroup
        quotedServices={quotedServices}
        title="Requested services"
        items={requested}
        showPlanningNotes={showPlanningNotes}
      />
    </div>
  );
}

export function BookingOverview({
  item,
  showPlanningNotes = false,
}: {
  item: Pick<BookingRequest, "eventDays" | "inquiryDetails">;
  showPlanningNotes?: boolean;
}) {
  const budget = item.inquiryDetails.budget?.trim();
  const note = item.inquiryDetails.notes?.trim();

  const days = [...item.eventDays].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <>
      {days.map((day) => {
        return (
          <section key={day.id}>
            <h3>{formatEnPhDate(new Date(`${day.date}T00:00:00Z`), "UTC")}</h3>
            <dl className="booking-overview-facts">
              <div>
                <dt>
                  <Icon name="location" size={18} /> Requested venue
                </dt>
                <dd>
                  {bookingDayVenueSummary(day)}
                  <VenueLocationSummary location={day.venueLocation} />
                </dd>
              </div>
              <div>
                <dt>
                  <Icon name="users" size={18} /> Guests
                </dt>
                <dd>{bookingDayGuestSummary(day)}</dd>
              </div>
            </dl>
            {day.setup && <p>Setup: {day.setup}</p>}
            {showPlanningNotes && day.notes && <p>{day.notes}</p>}
            <BookingDayServices
              day={day}
              showPlanningNotes={showPlanningNotes}
            />
          </section>
        );
      })}
      {budget && (
        <dl className="booking-overview-facts">
          <div>
            <dt>
              <Icon name="bank" size={18} /> Budget
            </dt>
            <dd>{formatBudget(budget)}</dd>
          </div>
        </dl>
      )}
      {note && (
        <section className="booking-overview-note">
          <h3>Your note</h3>
          <p>{note}</p>
        </section>
      )}
    </>
  );
}
