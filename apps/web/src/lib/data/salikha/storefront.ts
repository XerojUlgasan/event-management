import type {
  OrganizerCatalog,
  OrganizerCatalogItem,
} from "@event-management/contracts/organizer-catalog";
import { request } from "../../http/request";

export type PublicOrganizer = OrganizerCatalog["organizer"];

export type StorefrontListing = Pick<
  OrganizerCatalogItem,
  "id" | "slug" | "collection" | "name"
>;

export type StorefrontInquiryRequest = {
  requestId: string;
  expectedCustomerId?: string;
  eventType: string;
  contactName: string;
  phoneNumber: string;
  timeZone: string;
  requestedDays: { date: string }[];
  preferredLocation?: string;
  guestCount?: number;
  budget?: string;
  details?: string;
  listing?: Pick<StorefrontListing, "collection" | "id">;
};

export type StorefrontInquiryReceipt = {
  inquiryId: string;
  conversationId: string;
  reference: string;
};

export function sendStorefrontInquiry(
  organizerId: string,
  inquiry: StorefrontInquiryRequest,
) {
  return request<StorefrontInquiryReceipt>(
    `/organizers/${encodeURIComponent(organizerId)}/inquiries`,
    inquiry,
  );
}
