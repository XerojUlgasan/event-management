import { useState } from "react";
import { Button } from "@event-management/ui";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import "../../../../styles/workspaces/organizer/inquiry-quotations.css";
import { BookingPackage } from "../../../booking-requests/BookingPackage";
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
  const [managePackage, setManagePackage] = useState(false);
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
      {day && !closed && (
        <div className="quotation-actions">
          <Button
            variant="secondary"
            aria-expanded={managePackage}
            onClick={() => setManagePackage(!managePackage)}
          >
            Manage private package
          </Button>
        </div>
      )}
      {day && !closed && managePackage && (
        <BookingPackage
          key={day.id}
          id={inquiry.id}
          eventDayId={day.id}
          admin
          organizerId={organizer.id}
          onChanged={onChange}
        />
      )}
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
