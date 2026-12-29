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
  bookingEventDayStatusLabels,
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
  formatEnPhDate,
  formatEnPhDateTime,
} from "../../../../lib/utils/formatting/dates";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
import { formatBudget } from "../../../../lib/utils/formatting/money";
import "../../../../styles/workspaces/organizer/inquiries.css";

const submissionZone = "Asia/Manila";

const guestCountFormat = new Intl.NumberFormat("en-PH");

const eventDateRangeFormat = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeZone: "UTC",
});

const civilDate = (date: string) => new Date(`${date}T00:00:00Z`);

const guestLabel = (count: number) =>
  `${guestCountFormat.format(count)} ${count === 1 ? "guest" : "guests"}`;

function activeEventDays(inquiry: BookingRequest) {
  return inquiry.eventDays.filter(
    ({ status }) => status === "requested" || status === "scheduled",
  );
}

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
  const activeDays = activeEventDays(inquiry);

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

export function InquirySummary({
  inquiry,
  catalogPreview,
}: {
  inquiry: BookingRequest;
  catalogPreview?: InquiryCatalogPreview;
}) {
  const customer = inquiry.inquiryDetails.contact.name?.trim();
  const event = inquiry.eventType?.trim() || "Event";

  const photo =
    catalogPreview?.packagePhotoUrl ??
    catalogPreview?.services.find((item) => item.photoUrl)?.photoUrl;

  const [first] = activeEventDays(inquiry);

  return (
    <header className="event-cover">
      {photo && (
        <img
          src={catalogMediaSrc(photo)}
          alt=""
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
      <div className="event-cover-status">
        <InquiryStatus inquiry={inquiry} />
      </div>
      <h2>{customer ? customer + " · " + event : event}</h2>
      <div className="event-cover-facts">
        <Icon name="calendar" size={16} />
        <EventDates inquiry={inquiry} />
        {first?.startsAt && inquiry.eventDays.length === 1 && (
          <span>
            <Icon name="clock" size={16} />
            {formatEnPh(new Date(first.startsAt), {
              hour: "numeric",
              minute: "2-digit",
              timeZone: inquiry.timeZone || submissionZone,
            })}
          </span>
        )}
      </div>
    </header>
  );
}

function EventDates({ inquiry }: { inquiry: BookingRequest }) {
  const activeDays = activeEventDays(inquiry);

  if (!activeDays.length)
    return (
      <p className="event-overview-summary">
        <strong>No active dates</strong>
      </p>
    );

  const dates = activeDays.map(({ date }) => date).sort();

  const counts = activeDays.flatMap(({ guestCount }) => guestCount ?? []);

  const fewest = Math.min(...counts);
  const most = Math.max(...counts);

  return (
    <p className="event-overview-summary">
      <strong>
        {eventDateRangeFormat.formatRange(
          civilDate(dates[0]!),
          civilDate(dates.at(-1)!),
        )}
      </strong>
      <span>
        {`${activeDays.length} ${activeDays.length === 1 ? "day" : "days"}`}
        {counts.length > 0 &&
          ` · ${
            fewest === most
              ? guestLabel(most)
              : `${guestCountFormat.format(fewest)} to ${guestLabel(most)}`
          }`}
      </span>
    </p>
  );
}

function MissingValue({ children }: { children: ReactNode }) {
  return <span className="event-overview-missing">{children}</span>;
}

function InquiryDay({
  day,
  preview,
}: {
  day: BookingRequest["eventDays"][number];
  preview?: InquiryCatalogPreview;
}) {
  const date = civilDate(day.date);
  const active = day.status === "requested" || day.status === "scheduled";
  const missing = [
    day.guestCount == null,
    !day.venueName,
    !day.packageName,
    !day.services.length,
  ].filter(Boolean).length;

  return (
    <li className="inquiry-overview-group">
      <span className="event-overview-day-tile" aria-hidden="true">
        <small>{formatEnPh(date, { month: "short", timeZone: "UTC" })}</small>
        {formatEnPh(date, { day: "numeric", timeZone: "UTC" })}
      </span>
      <div className="event-overview-day">
        <div className="event-overview-day-heading">
          <h3>
            <time dateTime={day.date}>
              {formatEnPh(date, { weekday: "long", timeZone: "UTC" })}
              <span className="sr-only">, {bookingDate(day.date)}</span>
            </time>
          </h3>
          {!active ? (
            <Badge>{bookingEventDayStatusLabels[day.status]}</Badge>
          ) : (
            missing > 0 && <Badge tone="warning">{missing} missing</Badge>
          )}
          <span className="event-overview-guests">
            {day.guestCount == null ? (
              <MissingValue>Guests not provided</MissingValue>
            ) : (
              guestLabel(day.guestCount)
            )}
          </span>
        </div>
        <dl className="event-overview-facts">
          <InquiryField label="Venue">
            {day.venueName || <MissingValue>Not selected</MissingValue>}
          </InquiryField>
          <InquiryField label="Package">
            {day.packageName && preview?.packagePhotoUrl && (
              <img src={catalogMediaSrc(preview.packagePhotoUrl)} alt="" />
            )}
            {day.packageName || <MissingValue>Not selected</MissingValue>}
          </InquiryField>
          <InquiryField label="Services">
            {day.services.length ? (
              <ul role="list">
                {day.services.map(({ name }, index) => (
                  <li key={index}>
                    <ServicePhoto
                      service={preview?.services.find(
                        (item) => item.name === name,
                      )}
                    />
                    {name}
                  </li>
                ))}
              </ul>
            ) : (
              <MissingValue>None selected</MissingValue>
            )}
          </InquiryField>
        </dl>
      </div>
    </li>
  );
}

function ServicePhoto({
  service,
}: {
  service?: InquiryCatalogPreview["services"][number];
}) {
  return service?.photoUrl ? (
    <img src={catalogMediaSrc(service.photoUrl)} alt="" />
  ) : null;
}

export function InquiryRecord({
  inquiry,
  catalogPreview,
}: {
  inquiry: BookingRequest;
  catalogPreview?: InquiryCatalogPreview;
}) {
  const { inquiryDetails } = inquiry;
  const notes = inquiryDetails.notes?.trim();

  return (
    <section className="event-overview-section event-overview-record-section">
      <h2>Event days</h2>
      {inquiry.eventDays.length ? (
        <ul role="list" className="event-overview-days">
          {inquiry.eventDays.map((day) => (
            <InquiryDay
              key={day.id}
              day={day}
              preview={
                inquiry.eventDays.length === 1 ? catalogPreview : undefined
              }
            />
          ))}
        </ul>
      ) : (
        <p>No event days yet.</p>
      )}
      {notes && (
        <>
          <h2>Customer note</h2>
          <p className="inquiry-notes">{notes}</p>
        </>
      )}
      <details className="event-overview-record">
        <summary>
          <Icon name="chevron" size={16} />
          Request information
          {inquiry.submittedAt && (
            <span>
              Submitted{" "}
              {formatEnPhDate(new Date(inquiry.submittedAt), submissionZone)}
            </span>
          )}
        </summary>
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
