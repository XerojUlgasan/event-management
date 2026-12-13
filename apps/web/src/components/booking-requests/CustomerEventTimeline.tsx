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

export function CustomerEventTimeline({
  items,
  now,
  hasMore,
  onDetails,
  onOpenChat,
  idPrefix = "event",
}: {
  items: BookingRequest[];
  now: Date;
  hasMore: boolean;
  onDetails: (item: BookingRequest, opener: HTMLButtonElement) => void;
  onOpenChat?: (reference: string) => void;
  idPrefix?: string;
}) {
  return (
    <div className="customer-event-timeline">
      {groupCustomerEvents(items, now).map((group) => {
        if (!group.events.length) return null;

        return (
          <section
            className={`event-timeline-group event-timeline-${group.key}`}
            key={group.key}
            aria-labelledby={`${idPrefix}-group-${group.key}`}
          >
            <div className="event-timeline-heading">
              <h3 id={`${idPrefix}-group-${group.key}`}>{group.label}</h3>
              <span>
                {group.events.length}{" "}
                {hasMore
                  ? "loaded"
                  : group.events.length === 1
                    ? "request"
                    : "requests"}
              </span>
              <p>{group.description}</p>
            </div>
            <ul className="event-timeline-list">
              {group.events.map(({ item, date, dayCount }) => {
                const day = currentCustomerEventDays(item).find(
                  (day) => day.date === date,
                );

                const status = day && bookingEventDayStatusLabels[day.status];
                const changedDays = item.eventDays.length - dayCount;

                return (
                  <li key={item.id}>
                    <ListingCard
                      title={item.eventType?.trim() || "Event inquiry"}
                      titleId={`event-title-${item.id}`}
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
                      eyebrow={item.inquiryDetails.package?.name}
                      metadata={
                        <div>
                          <span className="event-timeline-schedule">
                            <Icon name="calendar" size={15} />
                            <span>
                              {day ? (
                                <>
                                  {dayCount > 1 &&
                                  (group.key === "upcoming" ||
                                    group.key === "today")
                                    ? `Next ${status?.toLowerCase()}`
                                    : status}{" "}
                                  {bookingDate(day.date)}
                                  {dayCount > 1
                                    ? ` · ${dayCount} ${status?.toLowerCase()} days`
                                    : ""}
                                  <span className="event-timeline-zone">
                                    {bookingEventDayTime(day, item.timeZone)} ·{" "}
                                    {item.timeZone}
                                  </span>
                                </>
                              ) : changedDays > 0 ? (
                                "No days currently scheduled"
                              ) : item.inquiryDetails.dateFlexible ? (
                                "Flexible date"
                              ) : (
                                "Date not provided"
                              )}
                              {changedDays > 0 && (
                                <span className="event-timeline-zone">
                                  {changedDays}{" "}
                                  {changedDays === 1
                                    ? "day changed"
                                    : "days changed"}
                                </span>
                              )}
                            </span>
                          </span>
                          {item.status === "needs_details" &&
                            !inquiryTerminalState(item) && (
                              <span className="event-timeline-attention">
                                The team needs more details. Open chat to follow
                                up.
                              </span>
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
                          {onOpenChat && (
                            <Button
                              variant="light"
                              icon="message"
                              onClick={() => onOpenChat(item.reference)}
                              aria-label={`Open chat for ${bookingRequestLabel(item.eventType, date)}`}
                            >
                              Open chat
                            </Button>
                          )}
                          <Button
                            variant="secondary"
                            onClick={(event) =>
                              onDetails(item, event.currentTarget)
                            }
                            aria-label={`View details for ${bookingRequestLabel(item.eventType, date)}`}
                          >
                            View details <Icon name="arrow" size={15} />
                          </Button>
                        </div>
                      }
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
