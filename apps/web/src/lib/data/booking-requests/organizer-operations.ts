import { request } from "../../http/request";
import type {
  ChatConversation,
  ChatThread,
  ChatMessage,
} from "../messages/conversations";
import type { BookingRequest } from "./requests";

export type StorefrontInquiryInput = {
  eventType: string;
  contactName: string;
  phoneNumber: string;
  date: string;
  timeZone: string;
  details: string;
  requestId: string;
  listing?: {
    collection: "packages" | "services" | "venues" | "showcases";
    slug: string;
  };
};

export type OrganizerQuotation = {
  id: string;
  inquiryId: string;
  eventType: string | null;
  contactName: string | null;
  version: number;
  status: string;
  amountMinor: number;
  currency: string;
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

export function submitStorefrontInquiry(
  organizerSlug: string,
  input: StorefrontInquiryInput,
) {
  return request<{ inquiryId: string; conversationId: string }>(
    `/organizers/${encodeURIComponent(organizerSlug)}/inquiries`,
    input,
  );
}

function operation<T>(organizerSlug: string, path: string, body?: unknown) {
  return request<T>(
    `/organizer-operations${path}`,
    body,
    undefined,
    undefined,
    {
      "X-Organizer-Slug": organizerSlug,
    },
  );
}

const cursorQuery = (cursor?: string) =>
  cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";

export const getOrganizerInquiries = (slug: string, cursor?: string) =>
  operation<{ bookingRequests: BookingRequest[]; nextCursor: string | null }>(
    slug,
    `/inquiries${cursorQuery(cursor)}`,
  );

export const getOrganizerInquiry = (slug: string, id: string) =>
  operation<{ bookingRequest: BookingRequest; conversationId: string | null }>(
    slug,
    `/inquiries/${encodeURIComponent(id)}`,
  );

export const getOrganizerConversations = (slug: string, cursor?: string) =>
  operation<{ conversations: ChatConversation[]; nextCursor: string | null }>(
    slug,
    `/conversations${cursorQuery(cursor)}`,
  );

export const getOrganizerThread = (slug: string, id: string, cursor?: string) =>
  operation<ChatThread>(
    slug,
    `/conversations/${encodeURIComponent(id)}${cursorQuery(cursor)}`,
  );

export const replyToOrganizerThread = (
  slug: string,
  id: string,
  body: string,
  requestId: string,
) =>
  operation<{ message: ChatMessage }>(
    slug,
    `/conversations/${encodeURIComponent(id)}/messages`,
    { body, requestId },
  );

export const getOrganizerQuotations = (slug: string, cursor?: string) =>
  operation<{ quotations: OrganizerQuotation[]; nextCursor: string | null }>(
    slug,
    `/quotations${cursorQuery(cursor)}`,
  );

export const getOrganizerSchedule = (slug: string, month: string) =>
  operation<{ eventDays: OrganizerEventDay[] }>(
    slug,
    `/schedule?month=${encodeURIComponent(month)}-01`,
  );
