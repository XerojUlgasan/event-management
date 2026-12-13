import type { MouseEvent, ReactNode } from "react";
import type {
  InquiryAttention,
  InquiryCatalogPreview,
  OrganizerConversationInbox,
} from "@event-management/contracts/inquiry-desk";
import {
  Avatar,
  Badge,
  CatalogThumbnail,
  Icon,
  type IconName,
} from "@event-management/ui";
import {
  CapacityNotice,
  BookingStatusBadge,
  bookingDate,
  bookingDateTime,
  bookingStatusLabels,
  requestedSummary,
} from "../../../booking-requests/BookingRequestDisplay";
import type { BookingRequest } from "../../../../lib/data/booking-requests/requests";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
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
  if (inquiry?.status === "cancelled" || inquiry?.status === "declined")
    return <BookingStatusBadge status={inquiry.status} />;

  if (attention?.closed) return <Badge>Closed</Badge>;

  if (attention?.confirmed) return <Badge tone="success">Confirmed</Badge>;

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
  const { agreedDetails, resolvedDetails, inquiryDetails } = inquiry;
  const { guestCount: guests, venue } = resolvedDetails;
  const guestsAgreed = Object.hasOwn(agreedDetails, "guestCount");

  const activeDates = inquiry.eventDays.filter(
    ({ status }) => status === "requested" || status === "scheduled",
  );

  return (
    <dl className={compact ? "inquiry-facts-compact" : "inquiry-fields"}>
      <InquiryField
        label={
          inquiry.salesMilestone === "booking_confirmed"
            ? "Scheduled dates"
            : "Planned dates"
        }
      >
        {activeDates.length
          ? `${bookingDate(activeDates[0].date)}${activeDates.length > 1 ? ` + ${activeDates.length - 1} more` : ""}`
          : inquiry.eventDays.length
            ? "No active dates"
            : requestedSummary(inquiry)}
      </InquiryField>
      {!compact || guestsAgreed || guests != null ? (
        <InquiryField
          label={!guestsAgreed ? "Requested guests" : "Agreed guests"}
        >
          {guests == null ? "Not provided" : guestCountFormat.format(guests)}
        </InquiryField>
      ) : null}
      {!compact && (
        <>
          <InquiryField label="Preferred venue">
            {venue || "Not provided"}
          </InquiryField>
          <InquiryField label="Contact number">
            {inquiryDetails.contact.phoneNumber?.trim() || "Not provided"}
          </InquiryField>
        </>
      )}
    </dl>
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
      {title && <h3>{title}</h3>}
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
}: {
  inquiry: BookingRequest;
  catalogPreview?: InquiryCatalogPreview;
}) {
  const { inquiryDetails } = inquiry;

  const services = inquiry.requestedServices.filter(
    (service) => !service.origin,
  );

  const packageName = inquiryDetails.package?.name;

  const samePackage = inquiryDetails.package?.id === inquiry.packageId;
  const packagePhoto = samePackage && catalogPreview?.packagePhotoUrl;

  const catalog = new Map(
    catalogPreview?.services.map((item) => [item.id, item]),
  );

  const included = [];
  const includedIds = new Set<string>();

  if (samePackage) {
    for (const item of catalog.values()) {
      if (!item.included) continue;

      includedIds.add(item.id);
      included.push(item);
    }

    for (const item of services) {
      if (!item.included || (item.serviceId && includedIds.has(item.serviceId)))
        continue;

      if (item.serviceId) includedIds.add(item.serviceId);

      included.push({
        name: item.name,
        photoUrl: item.serviceId ? catalog.get(item.serviceId)?.photoUrl : null,
      });
    }
  }

  const requested = services
    .filter(({ serviceId }) => !serviceId || !includedIds.has(serviceId))
    .map(({ name, serviceId }) => ({
      name,
      photoUrl: serviceId ? catalog.get(serviceId)?.photoUrl : null,
    }));

  const dates = inquiry.requestedDays?.map(({ date }) => bookingDate(date));

  const venue =
    inquiryDetails.venue?.name ??
    (inquiryDetails.venueMode === "need_venue"
      ? "Needs a venue"
      : inquiryDetails.venueMode === "outside"
        ? "Outside venue"
        : null);

  return (
    <section className="event-overview-section">
      <h2>Customer preferences</h2>
      <dl className="event-overview-facts">
        {dates?.length ? (
          <InquiryField label="Dates">{dates.join(", ")}</InquiryField>
        ) : (
          !inquiryDetails.datePreference && (
            <InquiryField label="Date preference">
              {inquiryDetails.dateFlexible
                ? "Flexible date"
                : "No date preference recorded"}
            </InquiryField>
          )
        )}
        {inquiryDetails.datePreference && (
          <InquiryField label="Date preference">
            {inquiryDetails.dateFlexible && <div>Flexible date</div>}
            {inquiryDetails.datePreference}
          </InquiryField>
        )}
        <InquiryField label="Venue">
          {venue || inquiryDetails.venuePreference || "Not provided"}
          {venue && inquiryDetails.venuePreference && (
            <div>{inquiryDetails.venuePreference}</div>
          )}
        </InquiryField>
        {packageName && (
          <InquiryField label="Package">
            <div className="inquiry-overview-package">
              {packagePhoto && (
                <CatalogThumbnail src={catalogMediaSrc(packagePhoto)} />
              )}
              {packageName}
            </div>
          </InquiryField>
        )}
        <InquiryField label="Services">
          {included.length + requested.length > 0 ? (
            <div className="inquiry-overview-services">
              <OverviewServices title="Included services" items={included} />
              <OverviewServices
                title={included.length ? "Requested services" : ""}
                items={requested}
              />
            </div>
          ) : (
            "None requested"
          )}
        </InquiryField>
      </dl>
      {inquiryDetails.notes?.trim() && (
        <p className="inquiry-notes">{inquiryDetails.notes.trim()}</p>
      )}
      <CapacityNotice booking={inquiry} />
      <details className="event-overview-record">
        <summary>Request information</summary>
        <dl className="event-overview-facts">
          {inquiry.organizerName && (
            <InquiryField label="Organizer">
              {inquiry.organizerName}
            </InquiryField>
          )}
          <InquiryField label="Reference">
            {inquiry.reference?.trim() || "Not recorded"}
          </InquiryField>
          <InquiryField label="Submitted">
            <time dateTime={inquiry.submittedAt || undefined}>
              {submittedLabel(inquiry)}
            </time>
          </InquiryField>
          {inquiryDetails.guestCount !== inquiry.resolvedDetails.guestCount &&
            inquiryDetails.guestCount != null && (
              <InquiryField label="Requested guests">
                {guestCountFormat.format(inquiryDetails.guestCount)}
              </InquiryField>
            )}
          {inquiryDetails.budget !== inquiry.resolvedDetails.budget &&
            inquiryDetails.budget && (
              <InquiryField label="Requested budget">
                {formatBudget(inquiryDetails.budget)}
              </InquiryField>
            )}
          {inquiryDetails.contact.phoneNumber?.trim() && (
            <InquiryField label="Phone">
              {inquiryDetails.contact.phoneNumber.trim()}
            </InquiryField>
          )}
          {services
            .filter(({ notes, hours }) => notes?.trim() || hours != null)
            .map((service, index) => (
              <InquiryField
                key={service.id ?? service.serviceId ?? index}
                label={service.name}
              >
                {bookingHoursLabel(service.hours)}
                {service.notes?.trim() && (
                  <div className="inquiry-notes">{service.notes.trim()}</div>
                )}
              </InquiryField>
            ))}
        </dl>
      </details>
    </section>
  );
}
