import type { InquiryAgreedScope } from "@event-management/contracts/inquiry-workflow";
import type { MouseEvent, ReactNode } from "react";
import type {
  InquiryAttention,
  InquiryCatalogPreview,
  OrganizerConversationInbox,
} from "@event-management/contracts/inquiry-desk";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  Avatar,
  Badge,
  CatalogThumbnail,
  Icon,
  type IconName,
} from "@event-management/ui";
import {
  BookingStatusBadge,
  bookingDate,
  bookingDateTime,
  bookingStatusLabels,
} from "../../../booking-requests/BookingRequestDisplay";
import type { BookingRequest } from "../../../../lib/data/booking-requests/requests";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
import { InquirySelections } from "../../../booking-requests/InquirySelections";
import {
  firstName,
  initialsFromName,
} from "../../../../lib/utils/formatting/name";
import {
  organizerBookingHref,
  organizerConversationHref,
} from "../../../../lib/navigation/salikha-routes";
import {
  enPhTimeFormatter,
  formatClockTime,
  formatEnPh,
  formatEnPhDateTime,
} from "../../../../lib/utils/formatting/dates";
import {
  bookingHoursLabel,
  formatBudget,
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
      ? formatEnPh(date, { timeZone, timeStyle: "short", hour12: true })
      : bookingDateTime(value, timeZone);
  } catch {
    return "To be confirmed";
  }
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
  agreedScope,
}: {
  inquiry: BookingRequest;
  agreedScope?: InquiryAgreedScope | null;
}) {
  const agreedDate = agreedScope?.eventDate;
  const agreedGuests = agreedScope?.guestCount;
  const eventDate =
    agreedDate === undefined ? requestedDays(inquiry)[0]?.date : agreedDate;
  const guests = agreedGuests === undefined ? inquiry.guestCount : agreedGuests;

  return (
    <dl className="inquiry-facts-compact">
      <InquiryField
        label={agreedDate === undefined ? "Requested date" : "Agreed date"}
      >
        {eventDate
          ? bookingDate(eventDate)
          : agreedDate === undefined && inquiry.inquiryDetails?.dateFlexible
            ? "Flexible"
            : "Not provided"}
      </InquiryField>
      {guests != null && (
        <InquiryField
          label={
            agreedGuests === undefined ? "Requested guests" : "Agreed guests"
          }
        >
          {guestCountFormat.format(guests)}
        </InquiryField>
      )}
    </dl>
  );
}

function OverviewSchedule({
  inquiry,
  agreedScope,
}: {
  inquiry: BookingRequest;
  agreedScope?: InquiryAgreedScope | null;
}) {
  const days = requestedDays(inquiry);
  const agreedDate = agreedScope?.eventDate;

  const day =
    agreedDate === undefined
      ? days[0]
      : days.find((item) => item.date === agreedDate);

  const date = agreedDate === undefined ? day?.date : agreedDate;
  const civilDate = date ? new Date(`${date}T00:00:00Z`) : null;
  const flexible =
    agreedDate === undefined && inquiry.inquiryDetails?.dateFlexible;
  const timeZone = agreedScope?.timeZone || inquiry.timeZone?.trim() || "UTC";

  function clock(agreed: string | null | undefined, requested?: string | null) {
    if (agreed !== undefined) return agreed ? formatClockTime(agreed) : null;

    return day && requested
      ? requestedTime(requested, day.date, timeZone)
      : null;
  }

  const start = clock(agreedScope?.startTime, day?.startsAt);
  const end = clock(agreedScope?.endTime, day?.endsAt);
  const times =
    start && end
      ? `${start} – ${end}`
      : start
        ? `Starts ${start}`
        : end
          ? `Ends ${end}`
          : null;
  const preference = inquiry.inquiryDetails?.datePreference;

  return (
    <div className="inquiry-overview-date">
      {civilDate && (
        <time dateTime={date ?? undefined} aria-hidden="true">
          <span>
            {formatEnPh(civilDate, { month: "short", timeZone: "UTC" })}
          </span>
          <strong>{civilDate.getUTCDate()}</strong>
        </time>
      )}
      <div>
        <h3>
          {civilDate
            ? formatEnPh(civilDate, { dateStyle: "full", timeZone: "UTC" })
            : flexible
              ? "Flexible date"
              : "Date not provided"}
        </h3>
        {times && (
          <p>
            {times}
            {timeZone !== submissionZone && ` · ${timeZone}`}
          </p>
        )}
        {agreedDate && <p>Agreed date</p>}
        {agreedDate === undefined && days.length > 1 && (
          <p>{days.length} requested dates</p>
        )}
        {flexible && (preference || date) && (
          <p>{preference || "Dates are flexible"}</p>
        )}
      </div>
    </div>
  );
}

function OverviewServices({
  title,
  items,
}: {
  title: string;
  items: { name: string; photoUrl?: string | null }[];
}) {
  if (!items.length) return null;

  const rows = items.map(({ name, photoUrl }, index) => (
    <li key={`${name}-${index}`}>
      {photoUrl && <CatalogThumbnail src={catalogMediaSrc(photoUrl)} />}
      <span>{name}</span>
    </li>
  ));

  return (
    <section className="inquiry-overview-group">
      <h3>{title}</h3>
      <ul>{rows.slice(0, 4)}</ul>
      {rows.length > 4 && (
        <details>
          <summary>
            {rows.length - 4} more {rows.length === 5 ? "service" : "services"}
          </summary>
          <ul>{rows.slice(4)}</ul>
        </details>
      )}
    </section>
  );
}

export function InquiryRecord({
  inquiry,
  catalogPreview,
  agreedScope,
}: {
  inquiry: BookingRequest;
  catalogPreview?: InquiryCatalogPreview;
  agreedScope?: InquiryAgreedScope | null;
}) {
  const days = requestedDays(inquiry);
  const savedZone = inquiry.timeZone?.trim();
  const timeZone = savedZone || "UTC";
  const details = inquiry.inquiryDetails;

  const services =
    inquiry.requestedServices?.filter(
      (service) => !service.included && service.origin !== "admin",
    ) ?? [];

  const packageName = details?.package?.name || inquiry.packageName?.trim();
  const selected = details?.services.length ? details.services : services;

  const serviceNames = selected.map((service) => service.name).join(" · ");

  // A cleared agreement field must override the submitted value, even when null.
  const current = {
    venue:
      details?.venue?.name ||
      inquiry.preferredVenueLocation?.trim() ||
      (details?.venueMode === "need_venue" ? "Needs a venue" : null),
    guestCount: inquiry.guestCount,
    budget: inquiry.budget?.trim(),
    packageName,
    services: serviceNames,
    ...agreedScope,
  };

  // Free-text agreement edits have no catalog identity.
  const samePackage =
    current.packageName && current.packageName === packageName;
  const packagePhoto = samePackage && catalogPreview?.packagePhotoUrl;

  const catalog = new Map(
    catalogPreview?.services.map((item) => [item.id, item]),
  );

  const included = [];
  const includedIds = new Set<string>();

  if (samePackage && current.services === serviceNames) {
    for (const item of catalog.values()) {
      if (!item.included) continue;

      includedIds.add(item.id);
      included.push(item);
    }

    for (const item of inquiry.requestedServices ?? []) {
      if (
        !item.included ||
        item.origin === "admin" ||
        (item.serviceId && includedIds.has(item.serviceId))
      )
        continue;

      if (item.serviceId) includedIds.add(item.serviceId);

      included.push({
        name: item.name,
        photoUrl: item.serviceId ? catalog.get(item.serviceId)?.photoUrl : null,
      });
    }
  }

  const requested =
    current.services === serviceNames
      ? selected
          .filter(({ serviceId }) => !serviceId || !includedIds.has(serviceId))
          .map(({ name, serviceId }) => ({
            name,
            photoUrl: serviceId ? catalog.get(serviceId)?.photoUrl : null,
          }))
      : [];

  const note = inquiry.specialRequests?.trim();
  const name = inquiry.contactName?.trim();

  return (
    <div className="inquiry-record inquiry-overview">
      <OverviewSchedule inquiry={inquiry} agreedScope={agreedScope} />
      <dl className="inquiry-overview-facts">
        <InquiryField
          icon="location"
          label={agreedScope?.venue === undefined ? "Venue" : "Agreed venue"}
        >
          {current.venue || "Not provided"}
        </InquiryField>
        <InquiryField
          icon="users"
          label={
            agreedScope?.guestCount === undefined ? "Guests" : "Agreed guests"
          }
        >
          {current.guestCount == null
            ? "Not provided"
            : guestCountFormat.format(current.guestCount)}
        </InquiryField>
        {current.budget && (
          <InquiryField
            icon="bank"
            label={
              agreedScope?.budget === undefined ? "Budget" : "Agreed budget"
            }
          >
            {formatBudget(current.budget)}
          </InquiryField>
        )}
      </dl>
      {(current.packageName || current.services) && (
        <section className="inquiry-overview-services">
          {current.packageName && (
            <div className="inquiry-overview-package">
              {packagePhoto && (
                <CatalogThumbnail src={catalogMediaSrc(packagePhoto)} />
              )}
              <div>
                <h3>Package</h3>
                <p>{current.packageName}</p>
              </div>
            </div>
          )}
          <OverviewServices title="Included services" items={included} />
          <OverviewServices title="Requested services" items={requested} />
          {current.services && current.services !== serviceNames && (
            <div>
              <h3>Agreed services</h3>
              <p>{current.services}</p>
            </div>
          )}
        </section>
      )}
      {note && (
        <section className="inquiry-overview-note">
          <h3>{name ? `Note from ${firstName(name)}` : "Customer note"}</h3>
          <p>{note}</p>
        </section>
      )}
      <details className="inquiry-brief-details">
        <summary>
          <Icon name="clipboard" size={17} />
          Original request
          <Icon name="chevron" size={16} />
        </summary>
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
                {formatBudget(inquiry.budget)}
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
