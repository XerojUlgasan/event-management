import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import { Button, CatalogThumbnail, ListingCard } from "@event-management/ui";
import { useEffect, useRef, useState } from "react";
import { getBookingPackage } from "../../lib/data/booking-requests/packages";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import { packageImageSrc } from "../../lib/data/catalog/packages";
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

function CustomerEventPackagePhoto({
  bookingId,
  dayId,
  packageId,
}: {
  bookingId: string;
  dayId: string;
  packageId: string;
}) {
  const thumbnail = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<string>();

  useEffect(() => {
    const target = thumbnail.current;

    if (!target) return;

    let active = true;
    let observer: IntersectionObserver | undefined;

    function load() {
      if (!active) return;

      void getBookingPackage(bookingId, dayId, false).then(
        ({ package: selected }) => {
          if (active && selected?.id === packageId) {
            setImage(packageImageSrc(selected.imageUrl));
          }
        },
        () => undefined,
      );
    }

    if (typeof IntersectionObserver === "undefined") load();
    else {
      observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry?.isIntersecting) return;

          observer?.disconnect();
          load();
        },
        { rootMargin: "160px" },
      );
      observer.observe(target);
    }

    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [bookingId, dayId, packageId]);

  return (
    <div className="event-timeline-photo" ref={thumbnail}>
      <CatalogThumbnail src={image} />
    </div>
  );
}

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
    quotationDayId?: string,
  ) => void;
  onOpenChat?: (bookingId: string) => void;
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

        const terminal = inquiryTerminalState(item);

        const showQuotation =
          item.salesMilestone === "quote_sent" ||
          item.eventDays.some(({ status }) => status === "scheduled");

        const showChat =
          !terminal && item.status === "needs_details" && onOpenChat;
        const hasFollowUp = showQuotation || Boolean(showChat);
        const selections = [day?.packageName, day?.venueName]
          .filter(Boolean)
          .join(" · ");
        const label = bookingRequestLabel(item.eventType, date);

        return (
          <li key={item.id}>
            <ListingCard
              title={item.eventType?.trim() || "Event inquiry"}
              titleId={`event-title-${item.id}`}
              description={
                <BookingStatusBadge
                  status={item.status}
                  milestone={item.salesMilestone}
                  eventDays={item.eventDays}
                />
              }
              media={
                day?.packageId ? (
                  <CustomerEventPackagePhoto
                    key={`${day.id}:${day.packageId}`}
                    bookingId={item.id}
                    dayId={day.id}
                    packageId={day.packageId}
                  />
                ) : undefined
              }
              metadata={
                <div className="event-timeline-copy">
                  <p className="event-timeline-schedule">
                    {day ? (
                      <>
                        <span>
                          {bookingEventDayStatusLabels[day.status]}{" "}
                          <time dateTime={day.date}>
                            {bookingDate(day.date)}
                          </time>
                          {dayCount > 1 && ` · ${dayCount} event days`}
                        </span>
                        {day.startsAt && (
                          <span className="event-timeline-time">
                            {bookingEventDayTime(day, item.timeZone)} ·{" "}
                            {item.timeZone}
                          </span>
                        )}
                      </>
                    ) : item.eventDays.length > 0 ? (
                      "No days currently scheduled"
                    ) : (
                      "No event days"
                    )}
                  </p>
                  {selections && <p>{selections}</p>}
                  {!terminal && day?.status === "requested" && (
                    <p>Your requested date is still tentative.</p>
                  )}
                </div>
              }
              actions={
                <>
                  {showQuotation ? (
                    <Button
                      aria-haspopup="dialog"
                      onClick={(event) =>
                        onDetails(
                          item,
                          event.currentTarget,
                          "quotation",
                          day?.id,
                        )
                      }
                      aria-label={`View quotation for ${label}`}
                    >
                      View quotation
                    </Button>
                  ) : (
                    showChat && (
                      <Button
                        icon="message"
                        onClick={() => showChat(item.id)}
                        aria-label={`Open chat for ${label}`}
                      >
                        Open chat
                      </Button>
                    )
                  )}
                  <Button
                    variant={hasFollowUp ? "light" : "primary"}
                    aria-haspopup="dialog"
                    onClick={(event) =>
                      onDetails(item, event.currentTarget, "overview")
                    }
                    aria-label={`View details for ${label}`}
                  >
                    View details
                  </Button>
                </>
              }
            />
          </li>
        );
      })}
    </ul>
  );
}
