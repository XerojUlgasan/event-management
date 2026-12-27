import { useEffect, useState, type ReactNode } from "react";
import {
  Button,
  ActionLink,
  Dialog,
  Icon,
  Markdown,
  Select,
  useNotifications,
} from "@event-management/ui";
import {
  getAdminBookingRequest,
  getMyBookingRequest,
  type BookingRequest,
} from "../../lib/data/booking-requests/requests";
import { getAdminConversationMemory } from "../../lib/data/messages/conversations";
import { getOrganizerInquiry } from "../../lib/data/messages/organizer-inbox";
import {
  bookingDate,
  BookingStatusBadge,
} from "../booking-requests/BookingRequestDisplay";
import { BookingOverview } from "../booking-requests/BookingOverview";
import { BookingPackage } from "../booking-requests/BookingPackage";
import { Quotations } from "../quotations/Quotations";
import { customerBookingRequestPath } from "../../lib/navigation/workspace-navigation";
import { adminBookingRequestPath } from "../app/routes";
import { ConversationDetailsPanel } from "./ConversationDetailsPanel";
import { ConversationEventPreparation } from "./ConversationEventPreparation";
import { useConversationPreparation } from "./use-conversation-preparation";

export type ConversationContextView = "details" | "package" | "quotation";

function ConversationAiNotes({ conversationId }: { conversationId: string }) {
  const [notes, setNotes] = useState<
    | { status: "loading" | "failed" }
    | { status: "loaded"; markdown: string | null }
  >({ status: "loading" });

  useEffect(() => {
    let active = true;
    void getAdminConversationMemory(conversationId).then(
      ({ markdown }) => {
        if (active) setNotes({ status: "loaded", markdown });
      },
      () => {
        if (active) setNotes({ status: "failed" });
      },
    );

    return () => {
      active = false;
    };
  }, [conversationId]);

  return (
    <section className="conversation-ai-notes">
      <h4>
        <Icon name="spark" size={15} />
        AI notes
      </h4>
      {notes.status === "loaded" && notes.markdown?.trim() ? (
        <Markdown source={notes.markdown} variant="message" />
      ) : (
        <p className="conversation-details-note" role="status">
          {notes.status === "loading"
            ? "Loading AI notes…"
            : notes.status === "failed"
              ? "AI notes are unavailable."
              : "No AI notes yet."}
        </p>
      )}
    </section>
  );
}

function EventDetails({
  booking,
  admin,
  conversationId,
  scopedOrganizer,
  preparation,
}: {
  booking: BookingRequest;
  admin: boolean;
  conversationId: string;
  scopedOrganizer: boolean;
  preparation: ReactNode;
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
      {preparation}
      {admin && !scopedOrganizer && (
        <ConversationAiNotes conversationId={conversationId} />
      )}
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

export function ConversationContext({
  bookingId,
  conversationId,
  admin,
  view,
  onClose,
  panelId,
  organizerId,
  organizerName,
}: {
  bookingId: string;
  conversationId: string;
  admin: boolean;
  view: ConversationContextView;
  onClose: () => void;
  panelId: string;
  organizerId?: string;
  organizerName?: string | null;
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
          <EventDetails
            booking={booking}
            admin={admin}
            conversationId={conversationId}
            scopedOrganizer={!!organizerId}
            preparation={
              showPreparation && (
                <ConversationEventPreparation {...preparation} />
              )
            }
          />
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
