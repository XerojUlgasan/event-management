import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import "../../../../styles/workspaces/organizer/inquiry-quotations.css";
import { Quotations } from "../../../quotations/Quotations";
import type { BookingRequest } from "../../../../lib/data/booking-requests/requests";

export const inquiryQuotationsId = "inquiry-quotations";

export function InquiryQuotations({
  inquiry,
  organizer,
  eventDayId,
  onChange,
  readOnly = false,
  planningRevision,
  onOpenPlanning,
  onOpenBooking,
}: {
  inquiry: BookingRequest;
  organizer: { id: string; slug: string };
  eventDayId: string;
  onChange?: () => void;
  readOnly?: boolean;
  planningRevision?: number;
  planningAvailable?: boolean;
  onOpenPlanning?: (dayId?: string) => void;
  onOpenBooking?: () => void;
}) {
  const day = inquiry.eventDays.find((entry) => entry.id === eventDayId);
  const closed =
    readOnly ||
    !!inquiryTerminalState(inquiry) ||
    !day ||
    (day.status !== "requested" && day.status !== "postponed");
  return (
    <section
      id={inquiryQuotationsId}
      className="inquiry-quotes"
      aria-label="Inquiry quotes"
    >
      {!day ? (
        <p role="alert">This event day is unavailable.</p>
      ) : (
        <Quotations
          inquiryQuote={{
            booking: inquiry,
            organizer,
            includedServices: new Set(),
            arrangementEditor: true,
            onOpenPlanning,
            onOpenBooking,
            onChanged: () => onChange?.(),
          }}
          bookingId={inquiry.id}
          eventDayId={eventDayId}
          organizerId={organizer.id}
          bookingStatus={inquiry.status}
          bookingRevision={inquiry.updatedAt}
          planningRevision={planningRevision}
          proposalAvailable
          readOnly={closed}
          onQuotationSent={onChange}
          onDraftSaved={onChange}
          onBookingChanged={() => onChange?.()}
          admin
        />
      )}
    </section>
  );
}
