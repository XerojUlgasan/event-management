import type { OrganizerInquiryInput } from "@event-management/contracts/organizer-inquiry";
import type {
  OrganizerCatalog,
  OrganizerCatalogDetail,
  OrganizerCatalogItem,
} from "@event-management/contracts/organizer-catalog";
import { request } from "../../http/request";

export type PublicOrganizer = OrganizerCatalog["organizer"];

export type StorefrontListing = Pick<
  OrganizerCatalogItem,
  "id" | "slug" | "collection" | "name"
> &
  Partial<
    Pick<
      OrganizerCatalogItem,
      | "description"
      | "imageUrl"
      | "location"
      | "maxGuests"
      | "pricePesos"
      | "includedServiceIds"
      | "packageServices"
      | "durationMinutes"
      | "packageAddons"
      | "packageVenueId"
      | "packageVenueIds"
      | "serviceAddons"
      | "includedMinutes"
      | "overtimeRateMinor"
      | "rateUnit"
      | "pricingMode"
      | "pricing"
    >
  >;

export type StorefrontInquiryReceipt = {
  inquiryId: string;
  conversationId: string;
};

export function getStorefrontCatalog(organizerSlug: string) {
  return request<OrganizerCatalog>(
    `/organizers/${encodeURIComponent(organizerSlug)}/catalog`,
  );
}

export function sendStorefrontInquiry(
  organizerId: string,
  inquiry: OrganizerInquiryInput & { conversationId?: string },
) {
  return request<StorefrontInquiryReceipt>(
    `/organizers/${encodeURIComponent(organizerId)}/inquiries`,
    inquiry,
  );
}

export function getStorefrontVenue(organizerSlug: string, slug: string) {
  return request<OrganizerCatalogDetail>(
    `/organizers/${encodeURIComponent(organizerSlug)}/catalog/venues/${encodeURIComponent(slug)}`,
  );
}
