import { Button, Icon } from "@event-management/ui";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import { BookingStatusBadge } from "./BookingRequestDisplay";

function eventArtwork(item: BookingRequest) {
  // Decorative SALIKHA photography. Keep each organizer's image stable across filters.
  const alternate =
    Number.parseInt((item.organizerId || item.id).slice(0, 1), 16) % 2;
  const type = item.eventType?.trim().toLowerCase() ?? "";

  if (/\bwedding\b/.test(type))
    return {
      kind: "Wedding",
      photo: alternate ? "catalog-ballroom" : "wedding",
    };

  if (/\b(birthday|debut)\b/.test(type))
    return {
      kind: "Birthday",
      photo: alternate ? "catalog-birthday" : "dessert",
    };

  if (/\b(corporate|conference|seminar|workshop)\b/.test(type))
    return { kind: "Other", photo: "catalog-conference" };

  return { kind: "Other", photo: alternate ? "dinner" : "catalog-greenery" };
}

function EventEmblem({ kind }: { kind: string }) {
  if (kind === "Other") return <Icon name="spark" size={23} />;

  return (
    <svg
      viewBox="0 0 36 36"
      aria-hidden="true"
      width="29"
      height="29"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === "Wedding" ? (
        <>
          <circle cx="13" cy="21" r="8.3" />
          <circle cx="23.1" cy="19.5" r="8.3" />
          <path d="m20 7 1.7-2.2h4L27.5 7 24 11.2h-.8Z M20 7h7.5M11 6v4M9 8h4M6 12v2M5 13h2" />
        </>
      ) : (
        <>
          <path d="M6 28h24M8 28V16a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12M8 19c3.6 0 3.3 3.1 6.7 3.1 1.7 0 2.3-3 4.4-3 2.1 0 2.3 3 4.5 3 2 0 2.2-2.9 4.4-2.9M12 14v-3m6 3v-3m6 3v-3M12 8l.4-1.4M18 8l.4-2.1M24 8l.4-1.4" />
        </>
      )}
    </svg>
  );
}

function BookingProgress({
  item,
  days,
  onOpenChat,
}: {
  item: BookingRequest;
  days: BookingRequest["eventDays"];
  onOpenChat?: (bookingId: string) => void;
}) {
  const terminal = inquiryTerminalState(item);

  if (item.status === "needs_details" && onOpenChat && !terminal) {
    return (
      <Button
        variant="plain"
        className="customer-needs-details"
        icon="message"
        onClick={() => onOpenChat(item.id)}
      >
        Needs details <Icon name="chevron" size={13} />
      </Button>
    );
  }

  const requested = days.filter((day) => day.status === "requested").length;

  if (days.length && !requested) return null;

  const confirmed = days.filter((day) => day.status === "scheduled").length;

  if (confirmed && requested && !terminal) {
    return (
      <span className="customer-booking-progress">
        <span
          aria-hidden="true"
          style={{
            backgroundImage: `conic-gradient(currentColor ${confirmed / (requested + confirmed)}turn, var(--transparent) 0)`,
          }}
        />
        {confirmed} of {confirmed + requested} days confirmed
      </span>
    );
  }

  return (
    <BookingStatusBadge
      status={item.status}
      milestone={item.salesMilestone}
      eventDays={item.eventDays}
    />
  );
}

export function CustomerEventHeader({
  item,
  days,
  year,
  onOpenChat,
}: {
  item: BookingRequest;
  days: BookingRequest["eventDays"];
  year?: string;
  onOpenChat?: (bookingId: string) => void;
}) {
  const { kind, photo } = eventArtwork(item);

  return (
    <>
      <header className="customer-booking-flag">
        {year && (
          <span className="customer-event-year" aria-hidden="true">
            {year}
          </span>
        )}
        <span className="customer-event-emblem" aria-hidden="true">
          <EventEmblem kind={kind} />
        </span>
        <div className="customer-event-identity">
          <h2>{item.eventType?.trim() || "Event inquiry"}</h2>
          {item.organizerName && <span>{item.organizerName}</span>}
        </div>
        <BookingProgress item={item} days={days} onOpenChat={onOpenChat} />
      </header>
      <div className="customer-itinerary-photo">
        <img src={`/images/${photo}.jpg`} alt="" loading="lazy" />
      </div>
    </>
  );
}
