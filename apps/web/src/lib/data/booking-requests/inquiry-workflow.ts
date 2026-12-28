import type {
  InquiryWorkflow,
  InquiryWorkflowAction,
  UseLatestDaySelectionVersionInput,
} from "@event-management/contracts/inquiry-workflow";
import { organizerInquiryRequest } from "./organizer-operations";

export const getInquiryWorkflow = (
  organizerId: string,
  inquiryId: string,
  before?: number,
) =>
  organizerInquiryRequest<InquiryWorkflow>(
    organizerId,
    inquiryId,
    `/workflow${before === undefined ? "" : `?before=${encodeURIComponent(before)}`}`,
  );

export const updateInquiryWorkflow = (
  organizerId: string,
  inquiryId: string,
  requestId: string,
  expectedRevision: number,
  expectedBookingRevision: string,
  action: InquiryWorkflowAction,
) =>
  organizerInquiryRequest<InquiryWorkflow>(
    organizerId,
    inquiryId,
    "/workflow",
    { requestId, expectedRevision, expectedBookingRevision, action },
  );

export const useLatestInquiryDayVersion = (
  organizerId: string,
  inquiryId: string,
  input: UseLatestDaySelectionVersionInput,
) =>
  organizerInquiryRequest<InquiryWorkflow>(
    organizerId,
    inquiryId,
    "/use-latest-version",
    input,
  );
