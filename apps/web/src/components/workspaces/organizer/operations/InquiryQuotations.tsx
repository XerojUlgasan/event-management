import type { Ref } from "react";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { InquiryCatalogPreview } from "@event-management/contracts/inquiry-desk";
import "../../../../styles/workspaces/organizer/inquiry-quotations.css";

import { Quotations } from "../../../quotations/Quotations";
import type { QuotationDraftNavigation } from "../../../quotations/QuotationComposer";
import type { BookingRequest } from "../../../../lib/data/booking-requests/requests";

export const inquiryQuotationsId = "inquiry-quotations";

export function InquiryQuotations({
  inquiry,
  organizer,
  onChange,
  readOnly = false,
  planningRevision,
  onOpenPlanning,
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
  return (
    <section id={inquiryQuotationsId} aria-label="Inquiry quotes">
      <Quotations
        bookingId={inquiry.id}
        organizerId={organizer.id}
        admin
        days={inquiry.eventDays}
        readOnly={readOnly || !!inquiryTerminalState(inquiry)}
        planningRevision={planningRevision}
        onQuotationSent={onChange}
        onRefreshBooking={onChange}
        draftNavigationRef={draftNavigationRef}
        onOpenPlanning={onOpenPlanning}
      />
    </section>
  );
}
