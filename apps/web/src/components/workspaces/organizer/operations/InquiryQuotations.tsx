import type { Ref } from "react";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { InquiryCatalogPreview } from "@event-management/contracts/inquiry-desk";
import "../../../../styles/workspaces/organizer/inquiry-quotations.css";
import { BookingPackage } from "../../../booking-requests/BookingPackage";
import { Quotations } from "../../../quotations/Quotations";
import type { QuotationDraftNavigation } from "../../../quotations/QuotationComposer";
import type { BookingRequest } from "../../../../lib/data/booking-requests/requests";

export const inquiryQuotationsId = "inquiry-quotations";

export function InquiryQuotations({
  inquiry,
  catalogPreview,
  organizer,
  eventDayId,
  onChange,
  readOnly = false,
  planningRevision,
  onOpenPlanning,
  onOpenBooking,
  draftNavigationRef,
}: {
  inquiry: BookingRequest;
  catalogPreview?: InquiryCatalogPreview;
  organizer: { id: string; slug: string };
  eventDayId: string;
  onChange?: () => void;
  readOnly?: boolean;
  planningRevision?: number;
  planningAvailable?: boolean;
  onOpenPlanning?: (dayId?: string) => void;
  onOpenBooking?: () => void;
  draftNavigationRef?: Ref<QuotationDraftNavigation>;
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
            catalogPreview,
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
          renderPackageControls={
            closed
              ? undefined
              : (price) => (
                  <BookingPackage
                    id={inquiry.id}
                    eventDayId={day.id}
                    admin
                    organizer={organizer}
                    onChanged={onChange}
                    presentation="quotation"
                    quotationPrice={price}
                    bookingRevision={inquiry.updatedAt}
                    planningRevision={planningRevision}
                  />
                )
          }
          proposalAvailable
          readOnly={closed}
          onQuotationSent={onChange}
          onDraftSaved={onChange}
          onBookingChanged={() => onChange?.()}
          draftNavigationRef={draftNavigationRef}
          admin
        />
      )}
    </section>
  );
}
