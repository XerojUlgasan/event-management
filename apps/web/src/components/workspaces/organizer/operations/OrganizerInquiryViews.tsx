import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { MouseEvent, ReactNode } from "react";
import type {
  InquiryAttention,
  InquiryCatalogPreview,
  OrganizerConversationInbox,
} from "@event-management/contracts/inquiry-desk";
import { Avatar, Badge, Icon, type IconName } from "@event-management/ui";
import {
  BookingStatusBadge,
  bookingDate,
  bookingDateTime,
  bookingStatusLabels,
} from "../../../booking-requests/BookingRequestDisplay";
import type { BookingRequest } from "@event-management/contracts/booking-requests";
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
import { formatBudget } from "../../../../lib/utils/formatting/money";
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
  if (inquiry?.status === "cancelled" || inquiry?.status === "declined")
    return (
      <BookingStatusBadge
        status={inquiry.status}
        milestone={inquiry.salesMilestone}
        eventDays={inquiry.eventDays}
      />
    );

  if (attention?.closed) return <Badge>Closed</Badge>;

  if (
    inquiry
      ? inquiryTerminalState(inquiry) === "confirmed"
      : attention?.confirmed
  )
    return <Badge tone="success">Confirmed</Badge>;

  if (attention?.isNew) return <Badge tone="accent">New</Badge>;

  if (attention?.needsReply) return <Badge tone="warning">Needs reply</Badge>;

  if (attention?.waitingMessageId)
    return <Badge tone="info">Waiting on customer</Badge>;

  if (attention?.followUpDue)
    return <Badge tone="warning">Follow-up due</Badge>;

  if (!inquiry) return null;

  const { status, salesMilestone } = inquiry;

  return Object.hasOwn(bookingStatusLabels, status) ? (
    <BookingStatusBadge
      status={status}
      milestone={salesMilestone}
      eventDays={inquiry.eventDays}
    />
  ) : (
    <Badge tone="neutral">Unknown status</Badge>
  );
}

function submittedLabel(inquiry: BookingRequest) {
  return inquiry.submittedAt
    ? bookingDateTime(inquiry.submittedAt, submissionZone)
    : "Not recorded";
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
  icon,
  label,
  children,
}: {
  icon?: IconName;
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <dt>
        {icon && <Icon name={icon} />}
        {label}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

export function InquiryScopeFacts({
  inquiry,
  compact,
}: {
  inquiry: BookingRequest;
  compact?: boolean;
}) {
  const activeDays = inquiry.eventDays.filter(
    ({ status }) => status === "requested" || status === "scheduled",
  );

  return (
    <dl className={compact ? "inquiry-facts-compact" : "inquiry-fields"}>
      <InquiryField label="Event days">
        {activeDays.length
          ? activeDays.map(({ date }) => bookingDate(date)).join(", ")
          : "No active dates"}
      </InquiryField>
      {!compact && (
        <InquiryField label="Contact number">
          {inquiry.inquiryDetails.contact.phoneNumber?.trim() || "Not provided"}
        </InquiryField>
      )}
    </dl>
  );
}

export function InquiryRecord({
  inquiry,
}: {
  inquiry: BookingRequest;
  catalogPreview?: InquiryCatalogPreview;
}) {
  const { inquiryDetails } = inquiry;

  return (
    <section className="event-overview-section">
      <h2>Event days</h2>
      {inquiry.eventDays.length ? (
        inquiry.eventDays.map((day) => (
          <section className="inquiry-overview-group" key={day.id}>
            <h3>{bookingDate(day.date)}</h3>
            <dl className="event-overview-facts">
              <InquiryField label="Guests">
                {day.guestCount == null
                  ? "Not provided"
                  : guestCountFormat.format(day.guestCount)}
              </InquiryField>
              <InquiryField label="Venue">
                {day.venueName || "Not selected"}
              </InquiryField>
              <InquiryField label="Package">
                {day.packageName || "Not selected"}
              </InquiryField>
              <InquiryField label="Services">
                {day.services.length
                  ? day.services.map(({ name }) => name).join(", ")
                  : "None selected"}
              </InquiryField>
            </dl>
          </section>
        ))
      ) : (
        <p>No event days yet.</p>
      )}
      {inquiryDetails.notes?.trim() && (
        <p className="inquiry-notes">{inquiryDetails.notes.trim()}</p>
      )}
      <details className="event-overview-record">
        <summary>Request information</summary>
        <dl className="event-overview-facts">
          {inquiry.organizerName && (
            <InquiryField label="Organizer">
              {inquiry.organizerName}
            </InquiryField>
          )}
          <InquiryField label="Submitted">
            <time dateTime={inquiry.submittedAt || undefined}>
              {submittedLabel(inquiry)}
            </time>
          </InquiryField>
          {inquiryDetails.budget && (
            <InquiryField label="Stated budget">
              {formatBudget(inquiryDetails.budget)}
            </InquiryField>
          )}
          {inquiryDetails.contact.phoneNumber?.trim() && (
            <InquiryField label="Phone">
              {inquiryDetails.contact.phoneNumber.trim()}
            </InquiryField>
          )}
        </dl>
      </details>
    </section>
  );
}
