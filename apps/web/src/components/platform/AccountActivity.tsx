import { useEffect, useRef, useState } from "react";
import { Button, Icon, Pagination } from "@event-management/ui";
import {
  BookingStatusBadge,
  bookingDate,
} from "../booking-requests/BookingRequestDisplay";
import {
  getAccountBookings,
  type AccountBooking,
} from "../../lib/data/account/activity";
import { usePagination } from "../../lib/pagination/use-pagination";
import { platformOrganizerBrand } from "../../lib/services/platform/organizer-brand";

type ActivityPage = Awaited<ReturnType<typeof getAccountBookings>>;

type Result = { kind: "ready"; data: ActivityPage } | { kind: "error" };

function EventRow({ event }: { event: AccountBooking }) {
  const brand = platformOrganizerBrand(
    event.organizer.slug,
    event.organizer.name,
  );
  const name = brand?.name ?? event.organizer.name;
  const date = event.requestedDays?.[0]?.date ?? event.preferredDate;
  const title = event.eventType.trim() || "Event inquiry";

  return (
    <li className="gather-event">
      <div>
        <p className="gather-overline">{name}</p>
        <h3>{title}</h3>
        {date && <time dateTime={date}>{bookingDate(date)}</time>}
      </div>
      <BookingStatusBadge status={event.status} />
      <a
        className="button button-secondary"
        href={event.href}
        aria-label={`View ${title} with ${name}`}
      >
        View inquiry <Icon name="arrow" size={16} />
      </a>
    </li>
  );
}

export function AccountActivity({ profileId }: { profileId: string }) {
  const pagination = usePagination(profileId);
  const { cursor } = pagination;
  const [result, setResult] = useState<Result>();
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const eventsHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let active = true;

    void getAccountBookings(cursor)
      .then((data) => {
        if (active) setResult({ kind: "ready", data });
      })
      .catch(() => {
        if (active) setResult({ kind: "error" });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [cursor, retry]);

  const data = result?.kind === "ready" ? result.data : null;

  function changePage(move: () => void) {
    setLoading(true);
    eventsHeading.current?.focus();
    move();
  }

  return (
    <section aria-labelledby="gather-events">
      <div className="gather-section-heading">
        <h2 id="gather-events" ref={eventsHeading} tabIndex={-1}>
          My events
        </h2>
        <a className="gather-text-link" href="/event-organizers">
          Browse organizers <Icon name="arrow" size={16} />
        </a>
      </div>
      {loading && (
        <p className="gather-surface" role="status">
          Loading your inquiries…
        </p>
      )}
      {!loading && result?.kind === "error" && (
        <div className="gather-surface gather-stack">
          <p role="alert">We couldn’t load your event inquiries.</p>
          <Button
            variant="secondary"
            onClick={() => {
              changePage(() => setRetry((count) => count + 1));
            }}
          >
            Try again
          </Button>
          {pagination.page > 1 && (
            <Button
              variant="link"
              onClick={() => {
                changePage(pagination.previous);
              }}
            >
              Previous page
            </Button>
          )}
        </div>
      )}
      {!loading &&
        data &&
        (data.bookingRequests.length ? (
          <ul className="gather-events-list">
            {data.bookingRequests.map((event) => (
              <EventRow key={event.id} event={event} />
            ))}
          </ul>
        ) : (
          <div className="gather-surface gather-stack">
            <Icon name="calendar" size={24} />
            <h3>No event inquiries yet</h3>
            <p>
              When you send an inquiry to an organizer, you can follow it here.
            </p>
          </div>
        ))}
      {data && (pagination.page > 1 || data.nextCursor) && (
        <Pagination
          page={pagination.page}
          hasNextPage={Boolean(data.nextCursor)}
          pending={loading}
          label="Event inquiry pages"
          onPrevious={() => changePage(pagination.previous)}
          onNext={() => changePage(() => pagination.next(data.nextCursor))}
        />
      )}
    </section>
  );
}
