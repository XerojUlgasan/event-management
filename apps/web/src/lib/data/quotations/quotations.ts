import type {
  Quotation,
  QuotationDraft,
  QuotationPreparation,
  SendQuotationInput,
} from "@event-management/contracts/quotations";
import { request } from "../../http/request";
import { organizerInquiryRequest } from "../booking-requests/organizer-operations";

export type {
  Quotation,
  QuotationItem,
} from "@event-management/contracts/quotations";

const quote = (id: string) => `/quotations/${encodeURIComponent(id)}`;

export const getQuotations = (
  id: string,
  admin: boolean,
  options: { cursor?: string; quotationId?: string; organizerId?: string } = {},
) => {
  const query = new URLSearchParams();

  if (options.cursor) query.set("cursor", options.cursor);

  if (options.quotationId) query.set("quotationId", options.quotationId);

  type Result = {
    quotations: Quotation[];
    nextCursor: string | null;
    currentOffer: Quotation | null;
  };

  if (options.organizerId)
    return organizerInquiryRequest<Result>(
      options.organizerId,
      id,
      "/quotations?" + query,
    );

  return request<Result>(
    `${admin ? "/admin" : ""}/booking-requests/${encodeURIComponent(id)}/quotations?${query}`,
  );
};

export const getQuotation = (id: string) =>
  request<{ quotation: Quotation }>(quote(id));

export const prepareQuotation = (id: string, organizerId?: string) =>
  organizerId
    ? organizerInquiryRequest<{ preparation: QuotationPreparation }>(
        organizerId,
        id,
        "/quotations/prepare",
      )
    : request<{ preparation: QuotationPreparation }>(
        `/admin/booking-requests/${encodeURIComponent(id)}/quotations/prepare`,
      );

export const saveQuotationDraft = (
  id: string,
  body: Omit<SendQuotationInput, "requestId">,
  organizerId: string,
) =>
  organizerInquiryRequest<{ draft: QuotationDraft }>(
    organizerId,
    id,
    "/quotations/draft",
    body,
  );

export const sendQuotation = (
  id: string,
  body: SendQuotationInput,
  organizerId?: string,
) =>
  organizerId
    ? organizerInquiryRequest<{ quotation: Quotation }>(
        organizerId,
        id,
        "/quotations/send",
        body,
      )
    : request<{ quotation: Quotation }>(
        `/admin/booking-requests/${encodeURIComponent(id)}/quotations/send`,
        body,
      );
