import type { ReactNode } from "react";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { InquiryCatalogPreview } from "@event-management/contracts/inquiry-desk";
import type { Quotation } from "@event-management/contracts/quotations";
import { Icon } from "@event-management/ui";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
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
  const { booking } = context;
  const { items, sentAt, version } = quotation;

  const day = booking.eventDays.find(({ id }) => id === quotation.eventDayId);

  const quotedPackage = items.find(({ type }) => type === "package");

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
      {day && (
        <section className="inquiry-quote-package">
          <div>
            <h3>{quotedPackage?.name ?? booking.eventType}</h3>
            <p>{bookingDate(day.date)}</p>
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
