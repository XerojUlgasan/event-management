import type {
  InquiryWorkflow,
  InquiryWorkflowAction,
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
  expectedBudgetRevision?: string,
) =>
  organizerInquiryRequest<InquiryWorkflow>(
    organizerId,
    inquiryId,
    "/workflow",
    {
      requestId,
      expectedRevision,
      expectedBookingRevision,
      expectedBudgetRevision,
      action,
    },
  );
