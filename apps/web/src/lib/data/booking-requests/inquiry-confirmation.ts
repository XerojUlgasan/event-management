import type {
  ConfirmationState,
  ConfirmInquiryInput,
  SaveConfirmationRuleInput,
} from "@event-management/contracts/inquiry-confirmation";
import { organizerInquiryRequest } from "./organizer-operations";

export const getInquiryConfirmation = (organizerId: string, id: string) =>
  organizerInquiryRequest<ConfirmationState>(organizerId, id, "/confirmation");

export const saveConfirmationRule = (
  organizerId: string,
  id: string,
  rule: SaveConfirmationRuleInput,
) =>
  organizerInquiryRequest<ConfirmationState>(
    organizerId,
    id,
    "/confirmation/rule",
    rule,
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
