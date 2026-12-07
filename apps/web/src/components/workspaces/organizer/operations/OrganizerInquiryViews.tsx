import type { InquiryAgreedScope } from "@event-management/contracts/inquiry-workflow";
import type { MouseEvent, ReactNode } from "react";
import type {
  InquiryAttention,
  OrganizerConversationInbox,
} from "@event-management/contracts/inquiry-desk";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { Avatar, Badge } from "@event-management/ui";
import {
  BookingStatusBadge,
  bookingDate,
  bookingDateTime,
  bookingStatusLabels,
} from "../../../booking-requests/BookingRequestDisplay";
import type { BookingRequest } from "../../../../lib/data/booking-requests/requests";
import { InquirySelections } from "../../../booking-requests/InquirySelections";
import { initialsFromName } from "../../../../lib/utils/formatting/name";
import {
  organizerBookingHref,
  organizerConversationHref,
} from "../../../../lib/navigation/salikha-routes";
import {
  enPhTimeFormatter,
  formatEnPh,
  formatEnPhDateTime,
} from "../../../../lib/utils/formatting/dates";
import {
  bookingHoursLabel,
  formatPesosFromMinor,
  pesosToCentavos,
} from "../../../../lib/utils/formatting/money";
import "../../../../styles/workspaces/organizer/inquiries.css";

const submissionZone = "Asia/Manila";

const guestCountFormat = new Intl.NumberFormat("en-PH");

export function InquiryStatus({
  inquiry,
  attention,
}: {
  inquiry?: BookingRequest;
  attention?: InquiryAttention | null;
}) {
  if (attention?.confirmed) return <Badge tone="success">Confirmed</Badge>;

  if (attention?.closed) return <Badge>Closed</Badge>;

  if (attention?.isNew) return <Badge tone="accent">New</Badge>;

  if (attention?.needsReply) return <Badge tone="warning">Needs reply</Badge>;

  if (attention?.waitingMessageId)
    return <Badge tone="info">Waiting on customer</Badge>;

  if (attention?.followUpDue)
    return <Badge tone="warning">Follow-up due</Badge>;

  if (!inquiry) return null;

  const { status, salesMilestone } = inquiry;

  return Object.hasOwn(bookingStatusLabels, status) ? (
    <BookingStatusBadge status={status} milestone={salesMilestone} />
  ) : (
    <Badge tone="neutral">Unknown status</Badge>
  );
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

export function ConversationRows({
  rows,
  workspaceHref,
  activeConversationId,
  activeInquiryId,
  readMessages,
  onOpen,
}: {
  rows: OrganizerConversationInbox["items"];
  workspaceHref: string;
  activeConversationId?: string;
  activeInquiryId?: string;
  readMessages: Record<string, string>;
  onOpen: (
    event: MouseEvent<HTMLAnchorElement>,
    selection: { kind: "conversation" | "inquiry"; id: string },
  ) => void;
}) {
  const today = new Date().toDateString();

  return (
    <ul className="inquiry-rows">
      {rows.map((row) => {
        const { conversationId, inquiryId, attention } = row;
        const target = conversationId
          ? { kind: "conversation" as const, id: conversationId }
          : inquiryId
            ? { kind: "inquiry" as const, id: inquiryId }
            : null;

        if (!target) return null;

        const key = `${target.kind}:${target.id}`;
        const selected =
          activeConversationId === conversationId ||
          activeInquiryId === inquiryId;
        const unread =
          conversationId && readMessages[conversationId] === row.lastMessageId
            ? 0
            : row.unreadCount;
        const date = new Date(row.updatedAt);

        return (
          <li key={key}>
            <a
              href={
                target.kind === "conversation"
                  ? organizerConversationHref(workspaceHref, target.id)
                  : organizerBookingHref(workspaceHref, target.id)
              }
              aria-current={selected || undefined}
              data-inbox-selection={key}
              data-inbox-inquiry={
                inquiryId ? `inquiry:${inquiryId}` : undefined
              }
              onClick={(event) => onOpen(event, target)}
            >
              <span aria-hidden="true">
                <Avatar
                  initials={initialsFromName(row.customerName)}
                  size="sm"
                />
              </span>
              <div className="organizer-message-preview">
                <div className="organizer-message-preview-top">
                  <strong>{row.customerName}</strong>
                  <time
                    dateTime={row.updatedAt}
                    title={formatEnPhDateTime(date)}
                  >
                    {date.toDateString() === today
                      ? enPhTimeFormatter.format(date)
                      : formatEnPh(date, { month: "short", day: "numeric" })}
                  </time>
                </div>
                <div className="organizer-event-line">
                  <span className="organizer-message-topic">
                    {row.eventType ||
                      (inquiryId ? "Event inquiry" : "General conversation")}
                  </span>
                  <InquiryStatus attention={attention} />
                </div>
                <div className="organizer-message-preview-bottom">
                  <span className="inquiry-row-snippet">
                    {row.preview || "No messages yet"}
                  </span>
                  {unread > 0 && (
                    <Badge variant="counter" tone="accent">
                      {unread}
                      <span className="sr-only"> unread</span>
                    </Badge>
                  )}
                </div>
                {attention?.followUpDue && attention.nextAction && (
                  <span className="inquiry-row-snippet">
                    Follow-up: {attention.nextAction}
                  </span>
                )}
              </div>
            </a>
          </li>
        );
      })}
    </ul>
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

export function InquiryScopeFacts({
  inquiry,
  agreedScope,
  compact,
}: {
  inquiry: BookingRequest;
  agreedScope?: InquiryAgreedScope | null;
  compact?: boolean;
}) {
  const agreedDate = agreedScope?.eventDate;
  const agreedGuests = agreedScope?.guestCount;
  const agreedVenue = agreedScope?.venue;
  const eventDate =
    agreedDate === undefined ? requestedDays(inquiry)[0]?.date : agreedDate;
  const guests = agreedGuests === undefined ? inquiry.guestCount : agreedGuests;
  const venue =
    agreedVenue === undefined
      ? inquiry.inquiryDetails?.venue?.name ||
        inquiry.preferredVenueLocation?.trim()
      : agreedVenue;

  return (
    <dl className={compact ? "inquiry-facts-compact" : "inquiry-fields"}>
      <InquiryField
        label={agreedDate === undefined ? "Requested date" : "Agreed date"}
      >
        {eventDate
          ? bookingDate(eventDate)
          : agreedDate === undefined && inquiry.inquiryDetails?.dateFlexible
            ? "Flexible"
            : "Not provided"}
      </InquiryField>
      {!compact || guests != null ? (
        <InquiryField
          label={
            agreedGuests === undefined ? "Requested guests" : "Agreed guests"
          }
        >
          {guests == null ? "Not provided" : guestCountFormat.format(guests)}
        </InquiryField>
      ) : null}
      {!compact && (
        <>
          <InquiryField
            label={
              agreedVenue === undefined ? "Preferred venue" : "Agreed venue"
            }
          >
            {venue || "Not provided"}
          </InquiryField>
          <InquiryField label="Contact number">
            {inquiry.phoneNumber?.trim() || "Not provided"}
          </InquiryField>
        </>
      )}
    </dl>
  );
}

export function InquiryRecord({
  inquiry,
  agreedScope,
}: {
  inquiry: BookingRequest;
  agreedScope?: InquiryAgreedScope | null;
}) {
  const days = requestedDays(inquiry);
  const savedZone = inquiry.timeZone?.trim();
  const timeZone = savedZone || "UTC";

  const services =
    inquiry.requestedServices?.filter(
      (service) => !service.included && service.origin !== "admin",
    ) ?? [];

  return (
    <div className="inquiry-record">
      <h3>Event summary</h3>
      <InquiryScopeFacts inquiry={inquiry} agreedScope={agreedScope} />
      <details className="inquiry-brief-details">
        <summary>Original request</summary>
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
              <InquiryField label="Name">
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
