import type {
  ConfirmationState,
  ConfirmInquiryInput,
  SaveInquiryBudgetReviewInput,
} from "@event-management/contracts/inquiry-confirmation";
import { organizerInquiryRequest } from "./organizer-operations";

export const getInquiryConfirmation = (organizerId: string, id: string) =>
  organizerInquiryRequest<ConfirmationState>(organizerId, id, "/confirmation");

export const saveInquiryBudgetReview = (
  organizerId: string,
  id: string,
  input: SaveInquiryBudgetReviewInput,
) =>
  organizerInquiryRequest<ConfirmationState>(
    organizerId,
    id,
    "/confirmation/budget",
    input,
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
