import { CatalogThumbnail, Icon } from "@event-management/ui";
import { useEffect, useState } from "react";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { getPackage } from "../../lib/data/catalog/packages";
import { getService } from "../../lib/data/catalog/services";
import { formatBudget } from "../../lib/utils/formatting/money";

function CatalogPhoto({
  id,
  kind,
}: {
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

  return photo ? <CatalogThumbnail src={photo} /> : null;
}

function ServiceGroup({
  title,
  items,
}: {
  title: string;
  items: { name: string; serviceId: string | null }[];
}) {
  if (!items.length) return null;

  // Bound catalog lookups even when the request contains a long service list.
  const previewCount = 4;
  const remaining = items.length - previewCount;

  const rows = items.map(({ serviceId, name }, index) => (
    <li key={`${serviceId ?? name}-${index}`}>
      {serviceId && index < previewCount && (
        <CatalogPhoto kind="service" id={serviceId} />
      )}
      <span>{name}</span>
    </li>
  ));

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

export function BookingOverview({ item }: { item: BookingRequest }) {
  const details = item.inquiryDetails;
  const venue =
    details?.venue?.name ||
    item.preferredVenueLocation?.trim() ||
    (details?.venueMode === "need_venue"
      ? "Needs a venue"
      : details?.venueMode === "outside"
        ? "Outside venue"
        : "Not provided");
  const budget = item.budget?.trim();
  const note = item.specialRequests?.trim();
  const packageName = details?.package?.name || item.packageName?.trim();
  const packageId = details?.package?.id ?? item.packageId;
  const services = item.requestedServices ?? [];

  const included = services.filter((service) => service.included);

  const requested = details?.services.length
    ? details.services
    : services.filter(
        (service) => !service.included && service.origin !== "admin",
      );

  return (
    <>
      <dl className="booking-overview-facts">
        <div>
          <dt>
            <Icon name="location" size={18} />
            Venue
          </dt>
          <dd>{venue}</dd>
        </div>
        <div>
          <dt>
            <Icon name="users" size={18} />
            Guests
          </dt>
          <dd>{item.guestCount?.toLocaleString("en-PH") ?? "Not provided"}</dd>
        </div>
        {budget && (
          <div>
            <dt>
              <Icon name="bank" size={18} />
              Budget
            </dt>
            <dd>{formatBudget(budget)}</dd>
          </div>
        )}
      </dl>
      {(packageName || included.length > 0 || requested.length > 0) && (
        <div className="booking-overview-services">
          {packageName && (
            <div className="booking-overview-package">
              {packageId && (
                <CatalogPhoto key={packageId} kind="package" id={packageId} />
              )}
              <div>
                <h3>Package</h3>
                <p>{packageName}</p>
              </div>
            </div>
          )}
          <ServiceGroup title="Included services" items={included} />
          <ServiceGroup title="Requested services" items={requested} />
        </div>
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
