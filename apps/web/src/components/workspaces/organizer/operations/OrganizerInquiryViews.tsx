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
  AgreedDetails,
  CapacityNotice,
  BookingEventDays,
  BookingStatusBadge,
  bookingDate,
  bookingDateTime,
  bookingStatusLabels,
  requestedSummary,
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

function OverviewSchedule({ inquiry }: { inquiry: BookingRequest }) {
  if (inquiry.eventDays.length) {
    return (
      <section className="inquiry-record-section">
        <h3>Event days</h3>
        <BookingEventDays
          days={inquiry.eventDays}
          timeZone={inquiry.timeZone}
        />
      </section>
    );
  }

  return (
    <div className="inquiry-overview-date">
      <div>
        <h3>
          {inquiry.inquiryDetails.dateFlexible
            ? "Flexible date"
            : "Date not provided"}
        </h3>
        {inquiry.inquiryDetails.datePreference && (
          <p>{inquiry.inquiryDetails.datePreference}</p>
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
}: {
  inquiry: BookingRequest;
  catalogPreview?: InquiryCatalogPreview;
}) {
  const { inquiryDetails, agreedDetails, resolvedDetails: current } = inquiry;

  const services = inquiry.requestedServices.filter(
    (service) => !service.origin,
  );

  const packageName = inquiryDetails.package?.name ?? inquiry.packageName;

  // An edited package name does not establish a catalog identity.
  const samePackage =
    current.packageName && current.packageName === packageName;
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

    const sameBookingPackage =
      !inquiryDetails.package ||
      inquiryDetails.package.id === inquiry.packageId;

    if (sameBookingPackage) {
      for (const item of services) {
        if (
          !item.included ||
          (item.serviceId && includedIds.has(item.serviceId))
        )
          continue;

        if (item.serviceId) includedIds.add(item.serviceId);

        included.push({
          name: item.name,
          photoUrl: item.serviceId
            ? catalog.get(item.serviceId)?.photoUrl
            : null,
        });
      }
    }
  }

  const requested = services
    .filter(({ serviceId }) => !serviceId || !includedIds.has(serviceId))
    .map(({ name, serviceId }) => ({
      name,
      photoUrl: serviceId ? catalog.get(serviceId)?.photoUrl : null,
    }));

  const note = inquiryDetails.notes?.trim();
  const name = inquiryDetails.contact.name?.trim();

  return (
    <div className="inquiry-record inquiry-overview">
      <OverviewSchedule inquiry={inquiry} />
      <dl className="inquiry-overview-facts">
        <InquiryField icon="location" label="Venue preference">
          {current.venue ||
            (inquiryDetails.venueMode === "need_venue"
              ? "Needs a venue"
              : "Not provided")}
        </InquiryField>
        <InquiryField
          icon="users"
          label={
            !Object.hasOwn(agreedDetails, "guestCount")
              ? "Guests"
              : "Agreed guests"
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
              !Object.hasOwn(agreedDetails, "budget")
                ? "Budget"
                : "Agreed budget"
            }
          >
            {formatBudget(current.budget)}
          </InquiryField>
        )}
      </dl>
      {(current.packageName || requested.length > 0) && (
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
        </section>
      )}
      {note && (
        <section className="inquiry-overview-note">
          <h3>{name ? `Note from ${firstName(name)}` : "Customer note"}</h3>
          <p>{note}</p>
        </section>
      )}
      <CapacityNotice booking={inquiry} />
      <AgreedDetails booking={inquiry} className="inquiry-fields" />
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
                {inquiryDetails.contact.name?.trim() || "Not provided"}
              </InquiryField>
              <InquiryField label="Phone number">
                {inquiryDetails.contact.phoneNumber?.trim() || "Not provided"}
              </InquiryField>
            </dl>
          </section>

          <section className="inquiry-record-section">
            <h3>Event preferences</h3>
            <dl className="inquiry-fields">
              <InquirySelections details={inquiryDetails} />
              <InquiryField label="Budget">
                {formatBudget(inquiryDetails.budget)}
              </InquiryField>
            </dl>
          </section>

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

          <section className="inquiry-record-section">
            <h3>Customer notes</h3>
            <p className="inquiry-notes">
              {inquiryDetails.notes?.trim() || "No notes provided."}
            </p>
          </section>
        </div>
      </details>
    </div>
  );
}
