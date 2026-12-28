import type { Ref } from "react";
import type { InquiryWorkflow } from "@event-management/contracts/inquiry-workflow";
import { Quotations } from "../../../quotations/Quotations";
import type { QuotationDraftNavigation } from "../../../quotations/QuotationComposer";
import type { BookingRequest } from "../../../../lib/data/booking-requests/requests";

export function InquiryQuotations({
  inquiry,
  organizerId,
  workflow,
  onChange,
  readOnly,
  planningRevision,
  onOpenPlanning,
  draftNavigationRef,
  onEditingChange,
}: {
  inquiry: BookingRequest;
  organizerId: string;
  workflow?: InquiryWorkflow;
  onChange?: () => void;
  readOnly: boolean;
  planningRevision: number;
  onOpenPlanning: (dayId?: string) => void;
  draftNavigationRef: Ref<QuotationDraftNavigation>;
  onEditingChange: (editing: boolean) => void;
}) {
  return (
    <Quotations
      bookingId={inquiry.id}
      organizerId={organizerId}
      admin
      days={workflow?.days ?? inquiry.eventDays}
      dayDecisions={workflow?.dayDecisions}
      timeZone={inquiry.timeZone}
      readOnly={readOnly}
      planningRevision={planningRevision}
      onQuotationSent={onChange}
      draftNavigationRef={draftNavigationRef}
      onEditingChange={onEditingChange}
      onOpenPlanning={onOpenPlanning}
    />
  );
}
