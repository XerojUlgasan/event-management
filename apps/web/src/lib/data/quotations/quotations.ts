import type {
  Quotation,
  QuotationDraft,
  QuotationPreparation,
  QuotationHistory,
  OrganizerQuotationComparison,
  KeepQuotationInput,
  SaveQuotationDraftInput,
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
  options: { eventDayId: string; cursor?: string; organizerId?: string },
) => {
  const query = new URLSearchParams({ eventDayId: options.eventDayId });

  if (options.cursor) query.set("cursor", options.cursor);

  if (options.organizerId)
    return organizerInquiryRequest<QuotationHistory>(
      options.organizerId,
      id,
      "/quotations?" + query,
    );

  return request<QuotationHistory>(
    `${admin ? "/admin" : ""}/booking-requests/${encodeURIComponent(id)}/quotations?${query}`,
  );
};

export const getQuotation = (id: string) =>
  request<{ quotation: Quotation }>(quote(id));

export const prepareQuotation = (
  id: string,
  eventDayId: string,
  organizerId?: string,
) =>
  organizerId
    ? organizerInquiryRequest<{ preparation: QuotationPreparation }>(
        organizerId,
        id,
        `/quotations/prepare?${new URLSearchParams({ eventDayId })}`,
      )
    : request<{ preparation: QuotationPreparation }>(
        `/admin/booking-requests/${encodeURIComponent(id)}/quotations/prepare?${new URLSearchParams({ eventDayId })}`,
      );

export const saveQuotationDraft = (
  id: string,
  body: SaveQuotationDraftInput,
  organizerId: string,
) =>
  organizerInquiryRequest<{ draft: QuotationDraft }>(
    organizerId,
    id,
    "/quotations/draft",
    body,
  );

export const getQuotationComparison = (
  organizerId: string,
  id: string,
  eventDayId: string,
) =>
  organizerInquiryRequest<OrganizerQuotationComparison | null>(
    organizerId,
    id,
    `/quotations/comparison?${new URLSearchParams({ eventDayId })}`,
  );

export const keepQuotation = (
  organizerId: string,
  id: string,
  body: KeepQuotationInput,
) =>
  organizerInquiryRequest<OrganizerQuotationComparison>(
    organizerId,
    id,
    "/quotations/keep",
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
