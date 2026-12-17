import type {
  ConfirmationState,
  ConfirmInquiryInput,
} from "@event-management/contracts/inquiry-confirmation";
import { organizerInquiryRequest } from "./organizer-operations";

export const getInquiryConfirmation = (
  organizerId: string,
  id: string,
  eventDayId: string,
) =>
  organizerInquiryRequest<ConfirmationState>(
    organizerId,
    id,
    `/confirmation?${new URLSearchParams({ eventDayId })}`,
  );

export const confirmInquiry = (
  organizerId: string,
  id: string,
  input: ConfirmInquiryInput,
) =>
  organizerInquiryRequest<ConfirmationState>(
    organizerId,
    id,
    "/confirmation",
    input,
  );
