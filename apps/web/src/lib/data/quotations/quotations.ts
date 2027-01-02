import type {
  BookingCheckout,
  BookingQuotation,
  QuotationResponseInput,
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

const checkoutClocks = new WeakMap<BookingQuotation, () => number>();

function rememberCheckoutClock(
  quotation: BookingQuotation,
  receivedAt: number,
) {
  const evaluatedAt = Date.parse(quotation.evaluatedAt ?? "");

  if (!Number.isFinite(evaluatedAt)) return;

  // Keep the same clock when switching away from and back to a saved version.
  checkoutClocks.set(
    quotation,
    () => evaluatedAt + Math.floor(performance.now() - receivedAt),
  );
}

export function quotationClock(quotation: BookingQuotation) {
  return checkoutClocks.get(quotation) ?? Date.now;
}

export const getQuotations = async (
  id: string,
  admin: boolean,
  options: { quotationId?: string; cursor?: string; organizerId?: string } = {},
) => {
  const query = new URLSearchParams();

  if (options.quotationId) query.set("quotationId", options.quotationId);

  if (options.cursor) query.set("cursor", options.cursor);

  if (options.organizerId)
    return organizerInquiryRequest<QuotationHistory>(
      options.organizerId,
      id,
      "/quotations?" + query,
    );

  const history = await request<QuotationHistory>(
    `${admin ? "/admin" : ""}/booking-requests/${encodeURIComponent(id)}/quotations?${query}`,
  );

  if (!admin) {
    const receivedAt = performance.now();

    for (const quotation of history.quotations ?? [])
      rememberCheckoutClock(quotation, receivedAt);

    if (history.currentOffer)
      rememberCheckoutClock(history.currentOffer, receivedAt);
  }

  return history;
};

export const getQuotation = (id: string) =>
  request<{ quotation: BookingQuotation }>(quote(id));

export const payDownPayment = (id: string) =>
  request<BookingCheckout>(quote(id) + "/payment", {});

export const respondToQuotation = async (
  id: string,
  body: QuotationResponseInput,
) => {
  const response = await request<{ quotation: BookingQuotation }>(
    quote(id) + "/response",
    body,
  );

  rememberCheckoutClock(response.quotation, performance.now());

  return response;
};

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
    ? organizerInquiryRequest<{ quotation: BookingQuotation }>(
        organizerId,
        id,
        "/quotations/send",
        body,
      )
    : request<{ quotation: BookingQuotation }>(
        `/admin/booking-requests/${encodeURIComponent(id)}/quotations/send`,
        body,
      );
