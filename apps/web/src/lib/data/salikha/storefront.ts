import type { CatalogSection } from "@event-management/contracts/catalog";
import { request } from "../../http/request";

export const storefrontCollections = {
  packages: "Packages",
  services: "Services",
  showcases: "Showcases",
} as const;

export type StorefrontCollection = keyof typeof storefrontCollections;

export type PublicOrganizer = {
  id: string;
  slug: string;
  name: string;
  location: string | null;
  description: string | null;
  imageUrl: string | null;
};

export type StorefrontListing = {
  id: string;
  slug: string;
  collection: StorefrontCollection;
  name: string;
  description: string | null;
  imageUrl: string | null;
  maxGuests?: number | null;
  price?: number | null;
  sections?: CatalogSection[];
};

export type OrganizerCatalogResponse = {
  organizer: PublicOrganizer;
  items: StorefrontListing[];
};

export type StorefrontInquiryRequest = {
  requestId: string;
  eventType: string;
  contactName: string;
  phoneNumber: string;
  timeZone: string;
  requestedDays: { date: string }[];
  preferredLocation?: string;
  guestCount?: number;
  budget?: string;
  details?: string;
  listing?: Pick<StorefrontListing, "collection" | "slug">;
};

export type StorefrontInquiryReceipt = {
  inquiryId: string;
  conversationId: string;
};

export function getOrganizerDirectory() {
  return request<{ organizers: PublicOrganizer[] }>("/organizer-directory");
}

export function getOrganizerCatalog(slug: string) {
  return request<OrganizerCatalogResponse>(
    `/organizers/${encodeURIComponent(slug)}/catalog`,
  );
}

export function sendStorefrontInquiry(
  slug: string,
  inquiry: StorefrontInquiryRequest,
) {
  return request<StorefrontInquiryReceipt>(
    `/organizers/${encodeURIComponent(slug)}/inquiries`,
    inquiry,
  );
}
