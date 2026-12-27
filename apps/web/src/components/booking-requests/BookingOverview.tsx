import { CatalogThumbnail, Icon } from "@event-management/ui";
import { useState } from "react";
import type { BookingRequest } from "@event-management/contracts/booking-requests";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { catalogPlaceholderIcons } from "../../lib/utils/formatting/catalog-icons";
import { formatBudget } from "../../lib/utils/formatting/money";
import { formatEnPhDate } from "../../lib/utils/formatting/dates";

function CatalogPhoto({
  bookingId,
  id,
  kind,
}: {
  bookingId: string;
  id: string;
  kind: "package" | "service" | "venue";
}) {
  const [failed, setFailed] = useState(false);

  if (failed) return null;

  const src = catalogMediaSrc(
    `/v1/catalog-media/bookings/${encodeURIComponent(bookingId)}/${kind}/${encodeURIComponent(id)}`,
  );

  return (
    <CatalogThumbnail
      src={src}
      fallbackIcon={catalogPlaceholderIcons[kind]}
      onImageError={() => setFailed(true)}
    />
  );
}

function ServiceGroup({
  bookingId,
  title,
  items,
  showPlanningNotes,
}: {
  bookingId: string;
  title: string;
  showPlanningNotes: boolean;
  items: {
    name: string;
    serviceId: string | null;
    requestedHours: number | null;
    requestedPax?: number | null;
    notes: string | null;
  }[];
}) {
  if (!items.length) return null;

  // Bound catalog lookups even when the request contains a long service list.
  const previewCount = 4;
  const remaining = items.length - previewCount;

  const rows = items.map(
    ({ serviceId, name, requestedHours, requestedPax, notes }, index) => (
      <li key={`${serviceId ?? name}-${index}`}>
        {serviceId && index < previewCount && (
          <CatalogPhoto bookingId={bookingId} kind="service" id={serviceId} />
        )}
        <span>
          {name}
          {requestedHours != null && ` · ${requestedHours} h`}
          {requestedPax != null && ` · ${requestedPax} pax`}
          {showPlanningNotes && notes && ` · ${notes}`}
        </span>
      </li>
    ),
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

export function BookingOverview({
  item,
  showPlanningNotes = false,
}: {
  item: Pick<BookingRequest, "id" | "eventDays" | "inquiryDetails">;
  showPlanningNotes?: boolean;
}) {
  const budget = item.inquiryDetails.budget?.trim();
  const note = item.inquiryDetails.notes?.trim();

  const days = [...item.eventDays].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <>
      {days.map((day) => {
        const included = day.services.filter((service) => service.included);

        const requested = day.services.filter((service) => !service.included);

        return (
          <section key={day.id}>
            <h3>{formatEnPhDate(new Date(`${day.date}T00:00:00Z`), "UTC")}</h3>
            <dl className="booking-overview-facts">
              <div>
                <dt>
                  <Icon name="location" size={18} /> Requested venue
                </dt>
                <dd>
                  {day.venueId && (
                    <CatalogPhoto
                      key={day.venueId}
                      bookingId={item.id}
                      kind="venue"
                      id={day.venueId}
                    />
                  )}
                  {day.venueName ?? "Not provided"}
                </dd>
              </div>
              <div>
                <dt>
                  <Icon name="users" size={18} /> Guests
                </dt>
                <dd>
                  {day.guestCount?.toLocaleString("en-PH") ?? "Not provided"}
                </dd>
              </div>
            </dl>
            {day.setup && <p>Setup: {day.setup}</p>}
            {showPlanningNotes && day.notes && <p>{day.notes}</p>}
            {(day.packageName || day.services.length > 0) && (
              <div className="booking-overview-services">
                {day.packageName && (
                  <div className="booking-overview-package">
                    {day.packageId && (
                      <CatalogPhoto
                        key={day.packageId}
                        bookingId={item.id}
                        kind="package"
                        id={day.packageId}
                      />
                    )}
                    <div>
                      <h3>Package</h3>
                      <p>{day.packageName}</p>
                    </div>
                  </div>
                )}
                <ServiceGroup
                  bookingId={item.id}
                  title="Included services"
                  items={included}
                  showPlanningNotes={showPlanningNotes}
                />
                <ServiceGroup
                  bookingId={item.id}
                  title="Requested services"
                  items={requested}
                  showPlanningNotes={showPlanningNotes}
                />
              </div>
            )}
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
