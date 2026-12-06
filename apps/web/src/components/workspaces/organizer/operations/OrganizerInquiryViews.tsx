import type { InquiryAgreedScope } from "@event-management/contracts/inquiry-workflow";
import type { MouseEvent, ReactNode } from "react";
import type { InquiryAttention } from "@event-management/contracts/inquiry-desk";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { Badge, Icon } from "@event-management/ui";
import {
  BookingStatusBadge,
  bookingDate,
  bookingDateTime,
  bookingStatusLabels,
} from "../../../booking-requests/BookingRequestDisplay";
import type { BookingRequest } from "../../../../lib/data/booking-requests/requests";
import { InquirySelections } from "../../../booking-requests/InquirySelections";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import {
  bookingHoursLabel,
  formatPesosFromMinor,
  pesosToCentavos,
} from "../../../../lib/utils/formatting/money";
import "../../../../styles/workspaces/organizer/inquiries.css";

const submissionZone = "Asia/Manila";

const guestCountFormat = new Intl.NumberFormat("en-PH");

function inquiryStatus({ status, salesMilestone }: BookingRequest) {
  return Object.hasOwn(bookingStatusLabels, status) ? (
    <BookingStatusBadge status={status} milestone={salesMilestone} />
  ) : (
    <Badge tone="neutral">Unknown status</Badge>
  );
}

function inquiryTitle(inquiry: BookingRequest) {
  return inquiry.eventType?.trim() || "Event inquiry";
}

function submittedLabel(inquiry: BookingRequest) {
  return inquiry.submittedAt
    ? bookingDateTime(inquiry.submittedAt, submissionZone)
    : "Not recorded";
}

function requestedDays(inquiry: BookingRequest) {
  if (inquiry.requestedDays?.length) return inquiry.requestedDays;

  return inquiry.preferredDate
    ? [
        {
          date: inquiry.preferredDate,
          startsAt: inquiry.startsAt,
          endsAt: inquiry.endsAt,
        },
      ]
    : [];
}

function requestedTime(value: string | null, day: string, timeZone: string) {
  if (!value) return "To be confirmed";

  const date = new Date(value);

  try {
    // Include the civil date when a requested interval runs into another day.
    return calendarDateInTimeZone(date, timeZone) === day
      ? formatEnPh(date, { timeZone, timeStyle: "short" })
      : bookingDateTime(value, timeZone);
  } catch {
    return "To be confirmed";
  }
}

function budgetLabel(value: string | null) {
  const budget = value?.trim();

  if (!budget) return "Not provided";

  // Intake also accepts free text, including ranges and explicit currencies.
  const minor = pesosToCentavos(Number(budget));

  return /^\d+(?:\.\d{1,2})?$/.test(budget) && Number.isSafeInteger(minor)
    ? formatPesosFromMinor(minor)
    : budget;
}

export function InquiryRows({
  inquiries,
  selectedId,
  hrefFor,
  onOpen,
}: {
  inquiries: (BookingRequest & { attention?: InquiryAttention })[];
  selectedId?: string;
  hrefFor: (id: string) => string;
  onOpen: (event: MouseEvent<HTMLAnchorElement>, id: string) => void;
}) {
  return (
    <>
      <div className="inquiry-columns" aria-hidden="true">
        <span>Customer and event</span>
        <span>Requested date</span>
        <span>Latest message and next action</span>
        <span>Attention</span>
      </div>
      <ul className="inquiry-rows" role="list">
        {inquiries.map((inquiry) => {
          const days = requestedDays(inquiry);
          const event = inquiryTitle(inquiry);
          const attention = inquiry.attention;
          const customer =
            inquiry.contactName?.trim() || "Customer not provided";

          return (
            <li
              className="inquiry-row"
              key={inquiry.id}
              data-selected={selectedId === inquiry.id}
            >
              <div className="inquiry-row-person">
                <strong>{customer}</strong>
                <span>{event}</span>
              </div>
              <div className="inquiry-row-date">
                <span className="inquiry-row-label">Requested date</span>
                <span>
                  {inquiry.inquiryDetails?.dateFlexible && !days.length
                    ? "Flexible date"
                    : days.length
                      ? bookingDate(days[0].date)
                      : "Date not provided"}
                </span>
                {days.length > 1 && (
                  <small>
                    +{days.length - 1} {days.length === 2 ? "date" : "dates"}
                  </small>
                )}
              </div>
              <div className="inquiry-row-date">
                <span className="inquiry-row-label">Latest message</span>
                <span className="inquiry-row-snippet">
                  {attention?.latestMessage?.trim() || "No message preview"}
                </span>
                {attention?.nextAction && (
                  <small className="inquiry-row-snippet">
                    Next: {attention.nextAction}
                  </small>
                )}
              </div>
              <div className="inquiry-row-status">
                {attention?.closed && <Badge>Inquiry closed</Badge>}
                {attention?.confirmed && (
                  <Badge tone="success">Booking confirmed</Badge>
                )}
                {attention?.isNew ? (
                  <Badge tone="accent">New</Badge>
                ) : (
                  attention?.needsReply && (
                    <Badge tone="warning">Needs reply</Badge>
                  )
                )}
                {attention?.waitingMessageId && (
                  <Badge tone="info">Waiting on customer</Badge>
                )}
                {attention?.followUpDue && (
                  <Badge tone="warning">Follow-up due</Badge>
                )}
              </div>
              <a
                id={`inquiry-view-${inquiry.id}`}
                className="inquiry-view button button-secondary button-size-small"
                href={hrefFor(inquiry.id)}
                aria-current={selectedId === inquiry.id ? "page" : undefined}
                aria-label={`View inquiry for ${event}, ${customer}${inquiry.reference ? `, ${inquiry.reference}` : ""}`}
                onClick={(event) => onOpen(event, inquiry.id)}
              >
                View
                <Icon name="chevron" size={16} />
              </a>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function InquiryField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function InquiryRecord({
  inquiry,
  attention,
  agreedScope,
}: {
  inquiry: BookingRequest;
  agreedScope?: InquiryAgreedScope | null;
  attention?: InquiryAttention;
}) {
  const days = requestedDays(inquiry);
  const savedZone = inquiry.timeZone?.trim();
  const timeZone = savedZone || "UTC";

  const agreedDate = agreedScope?.eventDate !== undefined;
  const eventDate = agreedDate ? agreedScope.eventDate : days[0]?.date;
  const guestCount =
    agreedScope?.guestCount === undefined
      ? inquiry.guestCount
      : agreedScope.guestCount;
  const venue =
    agreedScope?.venue === undefined
      ? inquiry.inquiryDetails?.venue?.name ||
        inquiry.preferredVenueLocation?.trim()
      : agreedScope.venue;

  const services =
    inquiry.requestedServices?.filter(
      (service) => !service.included && service.origin !== "admin",
    ) ?? [];

  return (
    <div className="inquiry-record">
      <header className="inquiry-record-header">
        <h2>{inquiryTitle(inquiry)}</h2>
        <dl className="inquiry-fields">
          <InquiryField label={agreedDate ? "Agreed date" : "Requested date"}>
            {eventDate
              ? bookingDate(eventDate)
              : !agreedDate && inquiry.inquiryDetails?.dateFlexible
                ? "Flexible date"
                : "Date not provided"}
          </InquiryField>
          <InquiryField label="Guests">
            {guestCount == null
              ? "Not provided"
              : guestCountFormat.format(guestCount)}
          </InquiryField>
          <InquiryField label="Venue">{venue || "Not provided"}</InquiryField>
          <InquiryField label="Customer">
            {inquiry.contactName?.trim() || "Not provided"}
          </InquiryField>
        </dl>
        {attention?.isNew ? (
          <Badge tone="accent">New</Badge>
        ) : attention?.confirmed ? (
          <Badge tone="success">Booking confirmed</Badge>
        ) : attention?.closed ? (
          <Badge>Inquiry closed</Badge>
        ) : attention?.needsReply ? (
          <Badge tone="warning">Needs reply</Badge>
        ) : attention?.waitingMessageId ? (
          <Badge tone="info">Waiting on customer</Badge>
        ) : (
          inquiryStatus(inquiry)
        )}
      </header>
      <details className="inquiry-brief-details">
        <summary>View full event brief</summary>
        <div className="inquiry-record">
          <dl className="inquiry-fields">
            {inquiry.organizerName && (
              <InquiryField label="Organizer">
                {inquiry.organizerName}
              </InquiryField>
            )}
            <InquiryField label="Reference">
              {inquiry.reference?.trim() || "Not recorded"}
            </InquiryField>
            <InquiryField label="Submitted (Manila time)">
              <time dateTime={inquiry.submittedAt || undefined}>
                {submittedLabel(inquiry)}
              </time>
            </InquiryField>
          </dl>

          <section className="inquiry-record-section">
            <h3>Contact</h3>
            <dl className="inquiry-fields">
              <InquiryField label="Customer">
                {inquiry.contactName?.trim() || "Not provided"}
              </InquiryField>
              <InquiryField label="Phone number">
                {inquiry.phoneNumber?.trim() || "Not provided"}
              </InquiryField>
            </dl>
          </section>

          <section className="inquiry-record-section">
            <h3>Requested dates and times</h3>
            <p className="inquiry-secondary">
              Time zone: {savedZone || "Not provided (times shown in UTC)"}
            </p>
            {days.length ? (
              <ul className="inquiry-days" role="list">
                {days.map((day) => (
                  <li key={day.date}>
                    <strong>{bookingDate(day.date)}</strong>
                    <dl className="inquiry-fields">
                      <InquiryField label="Start">
                        {requestedTime(day.startsAt, day.date, timeZone)}
                      </InquiryField>
                      <InquiryField label="End">
                        {requestedTime(day.endsAt, day.date, timeZone)}
                      </InquiryField>
                    </dl>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="inquiry-secondary">
                {inquiry.inquiryDetails?.dateFlexible
                  ? "Flexible date"
                  : "Date not provided"}
              </p>
            )}
            {days.length > 0 && inquiry.inquiryDetails?.dateFlexible && (
              <p className="inquiry-secondary">Dates are flexible.</p>
            )}
          </section>

          <InquirySelections details={inquiry.inquiryDetails} />

          <section className="inquiry-record-section">
            <h3>Event preferences</h3>
            <dl className="inquiry-fields">
              <InquiryField label="Guest count">
                {inquiry.guestCount == null
                  ? "Not provided"
                  : guestCountFormat.format(inquiry.guestCount)}
              </InquiryField>
              <InquiryField label="Budget">
                {budgetLabel(inquiry.budget)}
              </InquiryField>
              <InquiryField label="Preferred location">
                {inquiry.preferredVenueLocation?.trim() || "Not provided"}
              </InquiryField>
              <InquiryField label="Package">
                {inquiry.packageName?.trim() || "No package specified"}
              </InquiryField>
            </dl>
          </section>

          {!inquiry.inquiryDetails?.services.length && (
            <section className="inquiry-record-section">
              <h3>Requested services</h3>
              {services.length ? (
                <ul className="inquiry-services" role="list">
                  {services.map((service, index) => (
                    <li key={service.id ?? service.serviceId ?? index}>
                      <strong>{service.name}</strong>
                      <span className="inquiry-secondary">
                        {bookingHoursLabel(service.hours)}
                      </span>
                      {service.notes?.trim() && (
                        <p className="inquiry-notes">{service.notes}</p>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="inquiry-secondary">No services requested.</p>
              )}
            </section>
          )}

          <section className="inquiry-record-section">
            <h3>Customer notes</h3>
            <p className="inquiry-notes">
              {inquiry.specialRequests?.trim() || "No notes provided."}
            </p>
          </section>
        </div>
      </details>
    </div>
  );
}
