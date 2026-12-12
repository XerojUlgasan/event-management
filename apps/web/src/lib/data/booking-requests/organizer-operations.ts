import { request } from "../../http/request";
import type {
  Quotation,
  QuotationItem,
} from "@event-management/contracts/quotations";
import type {
  ChatThread,
  ChatMessage,
  ChatConversation,
} from "../messages/conversations";
import type {
  InquiryAttention,
  InquiryCatalogItem,
  InquiryCatalogPreview,
  OrganizerConversationInbox,
  InquiryFilter,
  InquiryReply,
} from "@event-management/contracts/inquiry-desk";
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
  Pick<
    Quotation,
    "baseAmountMinor" | "revisionReason" | "supersededAt" | "scope"
  > & {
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
  canPrepare: boolean;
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

export const getOrganizerInquiries = (
  organizerId: string,
  filter: InquiryFilter = "all_open",
  cursor?: string,
) => {
  const query = new URLSearchParams({ filter });

  if (cursor) query.set("cursor", cursor);

  return operation<{
    bookingRequests: (BookingRequest & { attention: InquiryAttention })[];
    counts: Record<InquiryFilter, number>;
    nextCursor: string | null;
  }>({ "X-Organizer-Id": organizerId }, `/inquiries?${query}`);
};

export const getOrganizerInquiry = (organizerId: string, id: string) =>
  operation<{
    bookingRequest: BookingRequest;
    catalogPreview: InquiryCatalogPreview;
    conversationId: string | null;
    attention: InquiryAttention;
  }>({ "X-Organizer-Id": organizerId }, `/inquiries/${encodeURIComponent(id)}`);

export const getInquiryCatalog = (
  organizerId: string,
  id: string,
  kind: InquiryCatalogItem["kind"],
  search: string,
  cursor?: string,
) => {
  const query = new URLSearchParams({ kind, q: search });

  if (cursor) query.set("cursor", cursor);

  return organizerInquiryRequest<{
    items: InquiryCatalogItem[];
    nextCursor: string | null;
  }>(organizerId, id, `/catalog?${query}`);
};

export const getOrganizerConversationInbox = (
  organizerId: string,
  filter: InquiryFilter,
  cursor?: string,
) => {
  const query = new URLSearchParams({ filter });

  if (cursor) query.set("cursor", cursor);

  return operation<OrganizerConversationInbox>(
    { "X-Organizer-Id": organizerId },
    `/conversation-inbox?${query}`,
  );
};

export const getOrganizerThread = (
  organizerId: string,
  id: string,
  cursor?: string,
) =>
  operation<ChatThread>(
    { "X-Organizer-Id": organizerId },
    `/conversations/${encodeURIComponent(id)}${cursorQuery(cursor)}`,
  );

type ReplyMode = Pick<
  ChatConversation,
  "aiEnabled" | "aiVersion" | "aiHandoff"
>;

export const updateOrganizerConversationAi = (
  organizerId: string,
  id: string,
  aiEnabled: boolean,
  expectedAiVersion: number,
) =>
  request<ReplyMode>(
    `/organizer-operations/conversations/${encodeURIComponent(id)}/ai`,
    { aiEnabled, expectedAiVersion },
    undefined,
    "PATCH",
    { "X-Organizer-Id": organizerId },
  );

export const replyToOrganizerThread = (
  organizerId: string,
  id: string,
  body: string,
  requestId: string,
  inquiryReply?: InquiryReply,
) =>
  operation<{ message: ChatMessage } & ReplyMode>(
    { "X-Organizer-Id": organizerId },
    `/conversations/${encodeURIComponent(id)}/messages`,
    { body, requestId, ...inquiryReply },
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
