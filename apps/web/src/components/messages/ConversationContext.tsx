import { useEffect, useState, useRef } from "react";
import {
  Button,
  Badge,
  Icon,
  ActionLink,
  Dialog,
  Select,
  useNotifications,
} from "@event-management/ui";
import {
  getAdminBookingRequest,
  getMyBookingRequest,
  type BookingRequest,
} from "../../lib/data/booking-requests/requests";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { BookingQuotation } from "@event-management/contracts/quotations";
import { getQuotations } from "../../lib/data/quotations/quotations";
import {
  formatBudget,
  formatQuotationMoney,
} from "../../lib/utils/formatting/money";
import type { ConversationPreparationState } from "./use-conversation-preparation";
import { getOrganizerInquiry } from "../../lib/data/messages/organizer-inbox";
import {
  bookingDate,
  BookingStatusBadge,
  BookingEventDate,
  bookingEventDayTime,
  bookingEventDayStatusLabels,
  eventDayTones,
} from "../booking-requests/BookingRequestDisplay";
import {
  BookingDayServices,
  BookingOverview,
  bookingDayGuestSummary,
  bookingDayVenueSummary,
} from "../booking-requests/BookingOverview";
import { BookingPackage } from "../booking-requests/BookingPackage";
import { Quotations } from "../quotations/Quotations";
import { customerBookingRequestPath } from "../../lib/navigation/workspace-navigation";
import { adminBookingRequestPath } from "../app/routes";
import { ConversationDetailsPanel } from "./ConversationDetailsPanel";
import { ConversationEventPreparation } from "./ConversationEventPreparation";
import { useConversationPreparation } from "./use-conversation-preparation";

export type ConversationContextView = "details" | "package" | "quotation";

function EventDetails({
  booking,
  admin,
  scopedOrganizer,
}: {
  booking: BookingRequest;
  admin: boolean;
  scopedOrganizer: boolean;
}) {
  return (
    <div className="conversation-details">
      <div className="conversation-details-heading">
        <span>Booking request</span>
        <BookingStatusBadge
          status={booking.status}
          milestone={booking.salesMilestone}
          eventDays={booking.eventDays}
        />
      </div>
      <h3>{booking.eventType}</h3>
      <BookingOverview item={booking} showPlanningNotes={admin} />
      {!scopedOrganizer && (
        <ActionLink
          href={
            admin
              ? adminBookingRequestPath(booking.id)
              : customerBookingRequestPath(booking.id)
          }
        >
          {admin ? "View inquiry" : "View in My Events"}
        </ActionLink>
      )}
    </div>
  );
}

type NextStep = { title: string; text: string; quote?: boolean };

function nextStep(
  booking: BookingRequest,
  reviewableOffer: BookingQuotation | null,
  prep: ConversationPreparationState,
): NextStep | null {
  const terminal = inquiryTerminalState(booking);

  if (terminal && terminal !== "confirmed") return null;

  if (reviewableOffer)
    return {
      title: "Review your quotation",
      text: `${formatQuotationMoney(reviewableOffer.totalAmountMinor)}${reviewableOffer.days.length > 1 ? " for all event days" : ""}`,
      quote: true,
    };

  if (booking.status === "needs_details")
    return {
      title: "Reply with more details",
      text: "The organizer needs more information. Reply in this chat.",
    };

  if (prep.status !== "loaded" || !prep.data) return null;

  const required = prep.data.requirements.filter(
    (item) => item.isRequired && !item.received,
  );

  if (!required.length) return null;

  const item = required[0];
  const due = item.dueAt
    ? `Due ${new Intl.DateTimeFormat("en-US", { timeZone: prep.data.timeZone, month: "short", day: "numeric", year: "numeric" }).format(new Date(item.dueAt))}. `
    : "";

  return {
    title: `${item.requirement} needed`,
    text: `${due}Reply in this chat.${required.length > 1 ? ` ${required.length - 1} more in Shared planning.` : ""}`,
  };
}

function CustomerEventDetails({
  booking,
  preparation,
  onViewQuotation,
}: {
  booking: BookingRequest;
  preparation: { state: ConversationPreparationState; onRetry: () => void };
  onViewQuotation?: () => void;
}) {
  const [quote, setQuote] = useState<
    | { status: "loading" | "failed"; offer: null }
    | { status: "loaded"; offer: BookingQuotation | null }
  >({ status: "loading", offer: null });
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    setQuote({ status: "loading", offer: null });
    void getQuotations(booking.id, false)
      .then((result) => {
        if (
          result.bookingRequestId !== booking.id ||
          result.quotations.some((q) => q.bookingRequestId !== booking.id) ||
          (result.currentOffer &&
            result.currentOffer.bookingRequestId !== booking.id)
        )
          throw new Error("Mismatched quotation");

        if (active) setQuote({ status: "loaded", offer: result.currentOffer });
      })
      .catch(() => {
        if (active) setQuote({ status: "failed", offer: null });
      });

    return () => {
      active = false;
    };
  }, [booking.id, attempt]);
  const offer = quote.offer;
  const expiry =
    offer?.canRespond && offer.expiresAt ? Date.parse(offer.expiresAt) : null;

  useEffect(() => {
    if (expiry === null || expiry <= now) return;

    const delay = Math.min(Math.max(expiry - Date.now() + 1, 1), 2_147_483_647);

    const timer = setTimeout(() => setNow(Date.now()), delay);

    return () => clearTimeout(timer);
  }, [expiry, now]);

  const reviewableOffer =
    offer?.canRespond && (expiry === null || expiry > now) ? offer : null;
  const accepted =
    !!offer && offer.customerResponse === "accepted" && !offer.withdrawnAt;
  const step =
    quote.status === "loading"
      ? null
      : nextStep(booking, reviewableOffer, preparation.state);
  const showWaiting =
    !step &&
    preparation.state.status !== "loading" &&
    accepted &&
    offer.canWithdraw &&
    !inquiryTerminalState(booking);
  const budget = booking.inquiryDetails.budget?.trim();
  const note = booking.inquiryDetails.notes?.trim();

  const days = [...booking.eventDays].sort((a, b) =>
    a.date.localeCompare(b.date),
  );

  return (
    <div className="customer-event-details" ref={panelRef} tabIndex={-1}>
      <div className="customer-event-heading">
        <h3>{booking.eventType}</h3>
        <BookingStatusBadge
          status={booking.status}
          milestone={booking.salesMilestone}
          eventDays={booking.eventDays}
        />
      </div>
      {quote.status === "failed" && (
        <div role="alert" className="conversation-context-error">
          <p>Unable to load quotation.</p>
          <Button
            variant="secondary"
            onClick={() => {
              panelRef.current?.focus({ preventScroll: true });
              setAttempt((v) => v + 1);
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {step && (
        <div className="customer-event-next">
          <small>Your next step</small>
          <strong>{step.title}</strong>
          <p>{step.text}</p>
          {step.quote && (
            <Button onClick={onViewQuotation}>Review quotation</Button>
          )}
        </div>
      )}
      {showWaiting && (
        <p className="customer-event-wait">
          Waiting for the organizer to confirm your booking.
        </p>
      )}
      {days.map((day) => {
        const replacement = days.find(
          (d) => d.id === day.replacementEventDayId,
        );

        return (
          <section className="customer-event-day" key={day.id}>
            <div className="customer-event-day-heading">
              <BookingEventDate date={day.date}>
                <p>
                  {day.startsAt && day.endsAt && (
                    <>
                      {bookingEventDayTime(day, booking.timeZone)}
                      <br />
                    </>
                  )}
                  {bookingDayVenueSummary(day, "Venue to be arranged")}
                  {day.guestCount != null &&
                    ` · Guests: ${bookingDayGuestSummary(day)}`}
                </p>
              </BookingEventDate>
              <Badge tone={eventDayTones[day.status]}>
                {bookingEventDayStatusLabels[day.status]}
              </Badge>
            </div>
            {day.status === "declined" && day.declineReason && (
              <p>{day.declineReason}</p>
            )}
            {day.setup && <p>Setup: {day.setup}</p>}
            {replacement && (
              <p>Replacement date · {bookingDate(replacement.date)}</p>
            )}
            {(day.packageName || day.services.length > 0) && (
              <details>
                <summary>
                  Package and services <Icon name="chevron" size={16} />
                </summary>
                <BookingDayServices day={day} />
              </details>
            )}
          </section>
        );
      })}
      {offer && !reviewableOffer && (
        <div className="customer-event-quote">
          <span>
            {accepted ? (
              <>
                Agreed total{" "}
                <strong>{formatQuotationMoney(offer.totalAmountMinor)}</strong>
              </>
            ) : (
              `Quotation version ${offer.version}`
            )}
          </span>
          <Button variant="link" onClick={onViewQuotation}>
            View quotation
          </Button>
        </div>
      )}
      <ConversationEventPreparation {...preparation} />
      {(budget || note) && (
        <details className="customer-event-budget">
          <summary>
            Your budget and note <Icon name="chevron" size={16} />
          </summary>
          {budget && <p>Your budget: {formatBudget(budget)}</p>}
          {note && <p className="customer-event-note">Your note: {note}</p>}
        </details>
      )}
      <ActionLink href={customerBookingRequestPath(booking.id)}>
        View full details in My Events
      </ActionLink>
    </div>
  );
}

export function ConversationContext({
  bookingId,
  conversationId,
  admin,
  view,
  onClose,
  panelId,
  organizerId,
  organizerName,
  onViewQuotation,
}: {
  bookingId: string;
  conversationId: string;
  admin: boolean;
  view: ConversationContextView;
  onClose: () => void;
  panelId: string;
  organizerId?: string;
  organizerName?: string | null;
  onViewQuotation?: () => void;
}) {
  const { notifyError } = useNotifications();
  const [booking, setBooking] = useState<BookingRequest | null>(null);
  const [eventDayId, setEventDayId] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const showPreparation = view === "details" && !admin && !organizerId;
  const preparation = useConversationPreparation(
    showPreparation ? conversationId : null,
  );

  useEffect(() => {
    let active = true;
    setPending(true);
    setError("");
    setBooking(null);
    const request = organizerId
      ? getOrganizerInquiry(organizerId, bookingId)
      : admin
        ? getAdminBookingRequest(bookingId)
        : getMyBookingRequest(bookingId);

    void request
      .then(({ bookingRequest }) => {
        if (active) setBooking(bookingRequest);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(notifyError(cause, "Unable to load event details."));
      })
      .finally(() => {
        if (active) setPending(false);
      });

    return () => {
      active = false;
    };
  }, [bookingId, admin, attempt, notifyError, organizerId]);

  const day =
    booking?.eventDays.find(({ id }) => id === eventDayId) ??
    booking?.eventDays[0];

  const body = (
    <>
      {pending && <p role="status">Loading event details…</p>}
      {error && (
        <div role="alert" className="conversation-context-error">
          <p>{error}</p>
          <Button
            variant="secondary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </Button>
        </div>
      )}
      {booking && view === "details" && (
        <>
          {(organizerName || booking.organizerName) && (
            <p className="conversation-details-organizer">
              {organizerName || booking.organizerName}
            </p>
          )}
          {showPreparation ? (
            <CustomerEventDetails
              booking={booking}
              preparation={preparation}
              onViewQuotation={onViewQuotation}
            />
          ) : (
            <EventDetails
              booking={booking}
              admin={admin}
              scopedOrganizer={!!organizerId}
            />
          )}
        </>
      )}
      {booking &&
        view !== "details" &&
        (day ? (
          <>
            {view === "package" && (
              <Select
                aria-label="Event day"
                value={day.id}
                onChange={(event) => setEventDayId(event.target.value)}
              >
                {booking.eventDays.map(({ id, date }, index) => (
                  <option key={id} value={id}>
                    Day {index + 1} · {bookingDate(date)}
                  </option>
                ))}
              </Select>
            )}
            {view === "package" ? (
              <BookingPackage
                key={day.id}
                id={bookingId}
                eventDayId={day.id}
                admin={admin}
                editable={false}
              />
            ) : (
              <Quotations
                bookingId={bookingId}
                days={booking.eventDays}
                timeZone={booking.timeZone}
                admin={admin}
                readOnly
                organizerId={organizerId}
              />
            )}
          </>
        ) : (
          <p>No event days are available.</p>
        ))}
    </>
  );

  return view === "details" ? (
    <ConversationDetailsPanel id={panelId} onClose={onClose}>
      {body}
    </ConversationDetailsPanel>
  ) : (
    <Dialog
      title={view === "package" ? "Current package" : "Quotations"}
      onClose={onClose}
      className="conversation-quotation-dialog"
    >
      {body}
    </Dialog>
  );
}
