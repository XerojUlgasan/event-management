import type { ReactNode } from "react";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { InquiryCatalogPreview } from "@event-management/contracts/inquiry-desk";
import type { Quotation } from "@event-management/contracts/quotations";
import { CatalogThumbnail, Icon } from "@event-management/ui";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { formatEnPhDateTime } from "../../lib/utils/formatting/dates";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";

export type InquiryQuoteContext = {
  booking: BookingRequest;
  catalogPreview?: InquiryCatalogPreview;
  organizer: { id: string; slug: string };
  includedServices: ReadonlySet<string>;
  arrangementEditor?: boolean;
  onOpenPlanning?: (dayId?: string) => void;
  onOpenBooking?: () => void;
  onChanged: (booking: BookingRequest) => void;
};

export function InquiryQuoteSummary({
  quotation,
  context,
  total,
  badge,
  action,
  children,
}: {
  quotation: Quotation;
  context: InquiryQuoteContext;
  total: string;
  badge: ReactNode;
  action: ReactNode;
  children: ReactNode;
}) {
  const { booking, catalogPreview, includedServices } = context;
  const { scope, offeredPackageId, items, sentAt, version } = quotation;
  const photoPackageId =
    booking.inquiryDetails?.package?.id ?? booking.packageId;
  const photo =
    offeredPackageId && offeredPackageId === photoPackageId
      ? catalogPreview?.packagePhotoUrl
      : null;

  const days = scope?.days ?? [];

  const facts = [
    days.length > 1
      ? `${days.length} event dates`
      : days[0] && bookingDate(days[0].date),
    scope?.guestCount != null &&
      `${scope.guestCount.toLocaleString("en-PH")} ${scope.guestCount === 1 ? "guest" : "guests"}`,
  ].filter(Boolean);

  // A booking add-on may have changed since this version was sent. Only the
  // issued line items and event scope describe what the customer received.
  const quoted = new Set([
    ...items.map((item) => item.serviceId),
    ...days.flatMap((day) => day.services.map((service) => service.serviceId)),
  ]);

  const included = new Set(scope?.services);

  const requested = booking.requestedServices.filter(
    (service) =>
      !service.origin &&
      !service.included &&
      service.serviceId &&
      !quoted.has(service.serviceId) &&
      !included.has(service.name),
  );

  const photos = new Map(
    catalogPreview?.services.map((service) => [service.id, service.photoUrl]),
  );

  const canAdd =
    action &&
    requested.every(
      (service) =>
        service.serviceId &&
        !service.offer &&
        !includedServices.has(service.serviceId),
    );

  return (
    <div className="inquiry-quote">
      <header className="inquiry-quote-total">
        <div>
          <h2>Quote total</h2>
          {badge}
        </div>
        <strong>{total}</strong>
        <p>
          Version {version}
          {sentAt && (
            <>
              {" "}
              ·{" "}
              <time dateTime={sentAt}>
                {formatEnPhDateTime(new Date(sentAt))}
              </time>
            </>
          )}
        </p>
      </header>
      {scope && !context.arrangementEditor && (
        <section className="inquiry-quote-package">
          {photo && <CatalogThumbnail src={catalogMediaSrc(photo)} />}
          <div>
            <h3>{scope.packageName ?? scope.eventType}</h3>
            {facts.length > 0 && <p>{facts.join(" · ")}</p>}
          </div>
        </section>
      )}
      {context.arrangementEditor ? (
        children
      ) : (
        <details className="inquiry-quote-details">
          <summary>
            <Icon name="clipboard" size={18} />
            View quote details
            <Icon name="chevron" size={16} />
          </summary>
          <div className="quotation-stack">{children}</div>
        </details>
      )}
      {requested.length > 0 && (
        <section className="inquiry-quote-extras">
          <h2>Requested services</h2>
          <p>
            {!scope
              ? "Check the quote details for what’s included."
              : canAdd
                ? "Not in the total. Add them when revising."
                : "Not listed in this quote."}
          </p>
          <ul>
            {requested.map((service) => {
              const src = service.serviceId && photos.get(service.serviceId);

              return (
                <li key={service.serviceId}>
                  <CatalogThumbnail src={src ? catalogMediaSrc(src) : null} />
                  <span>{service.name}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <footer>
        {action}
        {!inquiryTerminalState(booking) && (
          <p>
            <Icon name="info" size={16} />
            This quote doesn’t reserve the event date.
          </p>
        )}
      </footer>
    </div>
  );
}
