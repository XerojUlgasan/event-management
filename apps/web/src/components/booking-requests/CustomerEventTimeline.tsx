import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import { Button, Icon, ListingCard } from "@event-management/ui";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import {
  currentCustomerEventDays,
  groupCustomerEvents,
} from "../../lib/services/booking-requests/customer-event-timeline";
import {
  bookingDate,
  bookingEventDayStatusLabels,
  bookingEventDayTime,
  bookingRequestLabel,
  BookingStatusBadge,
} from "./BookingRequestDisplay";
import { inquiryVenueLabel } from "./InquirySelections";

export function CustomerEventTimeline({
  items,
  now,
  onDetails,
  onOpenChat,
}: {
  items: BookingRequest[];
  now: Date;
  onDetails: (
    item: BookingRequest,
    opener: HTMLButtonElement,
    section: "overview" | "quotation",
  ) => void;
  onOpenChat?: (reference: string) => void;
}) {
  const events = groupCustomerEvents(items, now).flatMap(
    ({ events }) => events,
  );

  return (
    <ul className="event-timeline-list">
      {events.map(({ item, date, dayCount }) => {
        const day = currentCustomerEventDays(item).find(
          (day) => day.date === date,
        );

        const details = item.inquiryDetails;
        const terminal = inquiryTerminalState(item);
        const showQuotation = item.salesMilestone === "quote_sent";
        const showChat =
          !terminal && item.status === "needs_details" && onOpenChat;
        const selections = [details.package?.name, inquiryVenueLabel(details)]
          .filter(Boolean)
          .join(" · ");
        const label = bookingRequestLabel(item.eventType, date);

        return (
          <li key={item.id}>
            <ListingCard
              title={item.eventType?.trim() || "Event inquiry"}
              titleId={`event-title-${item.id}`}
              description={item.organizerName ?? "Organizer unavailable"}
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
                <div className="event-timeline-copy">
                  <p className="event-timeline-schedule">
                    {day ? (
                      <>
                        {bookingEventDayStatusLabels[day.status]}{" "}
                        {bookingDate(day.date)}
                        {dayCount > 1 && ` · ${dayCount} event days`}
                        {day.startsAt && (
                          <>
                            {" "}
                            · {bookingEventDayTime(day, item.timeZone)} ·{" "}
                            {item.timeZone}
                          </>
                        )}
                      </>
                    ) : item.eventDays.length > 0 ? (
                      "No days currently scheduled"
                    ) : details.dateFlexible ? (
                      "Flexible date"
                    ) : (
                      "Date not provided"
                    )}
                  </p>
                  {selections && <p>{selections}</p>}
                  {!terminal && (
                    <p>
                      Submitting a request does not reserve a date or confirm a
                      booking.
                    </p>
                  )}
                </div>
              }
              badge={
                <BookingStatusBadge
                  status={item.status}
                  milestone={item.salesMilestone}
                />
              }
              actions={
                <div className="event-timeline-actions">
                  <Button
                    variant="secondary"
                    aria-haspopup="dialog"
                    onClick={(event) =>
                      onDetails(item, event.currentTarget, "overview")
                    }
                    aria-label={`View details for ${label}`}
                  >
                    View details
                  </Button>
                  {showQuotation ? (
                    <Button
                      aria-haspopup="dialog"
                      onClick={(event) =>
                        onDetails(item, event.currentTarget, "quotation")
                      }
                      aria-label={`View quotation for ${label}`}
                    >
                      View quotation
                    </Button>
                  ) : (
                    showChat && (
                      <Button
                        icon="message"
                        onClick={() => showChat(item.reference)}
                        aria-label={`Open chat for ${label}`}
                      >
                        Open chat
                      </Button>
                    )
                  )}
                </div>
              }
            />
          </li>
        );
      })}
    </ul>
  );
}
