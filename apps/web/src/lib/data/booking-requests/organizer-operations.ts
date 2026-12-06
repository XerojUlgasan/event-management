import { request } from "../../http/request";
import type {
  Quotation,
  QuotationItem,
} from "@event-management/contracts/quotations";
import type {
  ChatConversation,
  ChatThread,
  ChatMessage,
} from "../messages/conversations";
import type { BookingRequest } from "./requests";

export type OrganizerQuotation = {
  id: string;
  inquiryId: string;
  eventType: string | null;
  contactName: string | null;
  version: number;
  status: string;
  amountMinor: number;
  currency: string;
  sentAt: Quotation["sentAt"];
};

export type OrganizerQuotationDetail = OrganizerQuotation &
  Pick<Quotation, "baseAmountMinor" | "revisionReason" | "supersededAt"> & {
    conversationId: string | null;
    previousVersion: Quotation["version"] | null;
    items: Pick<
      QuotationItem,
      "id" | "description" | "direction" | "amountMinor"
    >[];
  };

export type OrganizerEventDay = {
  id: string;
  inquiryId: string;
  eventType: string | null;
  contactName: string | null;
  day: string;
  startsAt: string;
  endsAt: string;
  timeZone: string | null;
  status: string;
};

function operation<T>(
  scope: { "X-Organizer-Id": string } | { "X-Organizer-Slug": string },
  path: string,
  body?: unknown,
) {
  return request<T>(
    `/organizer-operations${path}`,
    body,
    undefined,
    undefined,
    scope,
  );
}

export function organizerInquiryRequest<T>(
  organizerId: string,
  bookingId: string,
  path: string,
  body?: unknown,
  method?: "PATCH" | "DELETE",
) {
  return request<T>(
    "/organizer-operations/inquiries/" + encodeURIComponent(bookingId) + path,
    body,
    undefined,
    method,
    { "X-Organizer-Id": organizerId },
  );
}

const cursorQuery = (cursor?: string) =>
  cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";

export const getOrganizerInquiries = (organizerId: string, cursor?: string) =>
  operation<{ bookingRequests: BookingRequest[]; nextCursor: string | null }>(
    { "X-Organizer-Id": organizerId },
    `/inquiries${cursorQuery(cursor)}`,
  );

export const getOrganizerInquiry = (organizerId: string, id: string) =>
  operation<{ bookingRequest: BookingRequest; conversationId: string | null }>(
    { "X-Organizer-Id": organizerId },
    `/inquiries/${encodeURIComponent(id)}`,
  );

export const getOrganizerConversations = (
  organizerId: string,
  cursor?: string,
) =>
  operation<{ conversations: ChatConversation[]; nextCursor: string | null }>(
    { "X-Organizer-Id": organizerId },
    `/conversations${cursorQuery(cursor)}`,
  );

export const getOrganizerThread = (
  organizerId: string,
  id: string,
  cursor?: string,
) =>
  operation<ChatThread>(
    { "X-Organizer-Id": organizerId },
    `/conversations/${encodeURIComponent(id)}${cursorQuery(cursor)}`,
  );

export const replyToOrganizerThread = (
  organizerId: string,
  id: string,
  body: string,
  requestId: string,
) =>
  operation<{ message: ChatMessage }>(
    { "X-Organizer-Id": organizerId },
    `/conversations/${encodeURIComponent(id)}/messages`,
    { body, requestId },
  );

export const getOrganizerQuotations = (slug: string, cursor?: string) =>
  operation<{ quotations: OrganizerQuotation[]; nextCursor: string | null }>(
    { "X-Organizer-Slug": slug },
    `/quotations${cursorQuery(cursor)}`,
  );

export const getOrganizerQuotation = (slug: string, id: string) =>
  operation<OrganizerQuotationDetail>(
    { "X-Organizer-Slug": slug },
    `/quotations/${encodeURIComponent(id)}`,
  );

export const getOrganizerSchedule = (slug: string, month: string) =>
  operation<{ eventDays: OrganizerEventDay[] }>(
    { "X-Organizer-Slug": slug },
    `/schedule?month=${encodeURIComponent(month)}-01`,
  );
