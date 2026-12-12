import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import { inquiryVenueLabel } from "./InquirySelections";
import { Button, Icon, ListingCard } from "@event-management/ui";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import { groupCustomerEvents } from "../../lib/services/booking-requests/customer-event-timeline";
import {
  bookingDate,
  bookingRequestLabel,
  BookingStatusBadge,
} from "./BookingRequestDisplay";
import { localInput } from "../../lib/utils/event-days/event-day-time";
import { formatEnPh } from "../../lib/utils/formatting/dates";

function requestedTime(item: BookingRequest, date: string | null) {
  const day = item.requestedDays?.find((day) => day.date === date);

  const startsAt = day ? day.startsAt : item.startsAt;
  const endsAt = day ? day.endsAt : item.endsAt;

  if (!startsAt || !endsAt) return null;

  const overnight =
    localInput(startsAt, item.timeZone).slice(0, 10) !==
    localInput(endsAt, item.timeZone).slice(0, 10);
  const start = formatEnPh(new Date(startsAt), {
    timeStyle: "short",
    timeZone: item.timeZone,
  });
  const end = formatEnPh(new Date(endsAt), {
    ...(overnight ? { dateStyle: "medium" } : {}),
    timeStyle: "short",
    timeZone: item.timeZone,
  });

  return `${start} – ${end}`;
}

export function CustomerEventTimeline({
  items,
  now,
  onDetails,
  onOpenChat,
}: {
  items: BookingRequest[];
  now: Date;
  onDetails: (item: BookingRequest, tab?: "details" | "quotation") => void;
  onOpenChat?: (reference: string) => void;
}) {
  const events = groupCustomerEvents(items, now).flatMap(
    (group) => group.events,
  );

  return (
    <ul className="event-timeline-list">
      {events.map(({ item, date, dayCount, group }) => {
        const terminal = inquiryTerminalState(item);
        const label = bookingRequestLabel(item.eventType, date);
        const venue =
          inquiryVenueLabel(item.inquiryDetails) ?? item.preferredVenueLocation;
        const packageName =
          item.inquiryDetails?.package?.name ?? item.packageName;
        const time = requestedTime(item, date);
        const next =
          dayCount > 1 && (group === "upcoming" || group === "today");

        return (
          <li key={item.id}>
            <ListingCard
              title={item.eventType?.trim() || "Event inquiry"}
              titleAs="h2"
              titleId={`event-title-${item.id}`}
              description={item.organizerName || "Organizer unavailable"}
              media={
                <div className="event-timeline-date" aria-hidden="true">
                  {date ? (
                    <>
                      <span>
                        {new Intl.DateTimeFormat("en-PH", {
                          month: "short",
                          timeZone: "UTC",
                        }).format(new Date(`${date}T00:00:00Z`))}
                      </span>
                      <strong>{Number(date.slice(8, 10))}</strong>
                      <span>{date.slice(0, 4)}</span>
                    </>
                  ) : (
                    <Icon name="calendar" size={25} />
                  )}
                </div>
              }
              metadata={
                <>
                  <span className="event-timeline-schedule">
                    <Icon name="calendar" size={16} />
                    <span>
                      {date ? (
                        <>
                          {next ? "Next requested" : "Requested"}{" "}
                          {bookingDate(date)}
                          {dayCount > 1 && ` · ${dayCount} requested days`}
                        </>
                      ) : item.inquiryDetails?.dateFlexible ? (
                        "Flexible date"
                      ) : (
                        "Date not provided"
                      )}
                      {time && ` · ${time} (${item.timeZone})`}
                    </span>
                  </span>
                  {packageName && (
                    <span>
                      <Icon name="box" size={16} />
                      {packageName}
                    </span>
                  )}
                  {venue && (
                    <span>
                      <Icon name="location" size={16} />
                      {venue}
                    </span>
                  )}
                </>
              }
              badge={
                <BookingStatusBadge
                  status={item.status}
                  milestone={item.salesMilestone}
                />
              }
              actions={
                <>
                  {!terminal && (date || item.status === "needs_details") && (
                    <span className="customer-events-notice">
                      <Icon name="info" size={16} />
                      <span>
                        {item.status === "needs_details" &&
                          "Your organizer needs more details. "}
                        {date && "Your requested date isn’t reserved yet."}
                      </span>
                    </span>
                  )}
                  <div className="event-timeline-actions">
                    <Button
                      variant="secondary"
                      onClick={() => onDetails(item)}
                      aria-label={`View details for ${label}`}
                    >
                      View details
                    </Button>
                    {item.salesMilestone === "quote_sent" &&
                    item.status !== "needs_details" ? (
                      <Button
                        icon="clipboard"
                        onClick={() => onDetails(item, "quotation")}
                        aria-label={`View quotation for ${label}`}
                      >
                        View quotation
                      </Button>
                    ) : (
                      onOpenChat && (
                        <Button
                          icon="message"
                          onClick={() => onOpenChat(item.reference)}
                          aria-label={`Open chat for ${label}`}
                        >
                          Open chat
                        </Button>
                      )
                    )}
                  </div>
                </>
              }
            />
          </li>
        );
      })}
    </ul>
  );
}
