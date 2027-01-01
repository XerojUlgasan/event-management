import type { EventType } from "./catalog-filters.js";
import type { VenuePin } from "./organizer-catalog.js";
import type { CatalogGalleryImage } from "./catalog-media.js";
import type {
  PackageAddon,
  PackageContents,
  PackageInclusionUnit,
  PackageServiceCard,
  PackageServiceInput,
  PackageServiceVersion,
  ServiceCategory,
  ServicePricingTerms,
  ServiceRateUnit,
} from "./catalog-service-terms.js";

export type { CatalogGalleryImage } from "./catalog-media.js";
export type {
  HouseRule,
  PackageAddon,
  PackageAddonUnit,
  ServiceRateUnit,
  PackageContents,
  PackageInclusion,
  PackageInclusionUnit,
  ServiceCategory,
  ServicePricingMode,
  ServicePricingTerms,
} from "./catalog-service-terms.js";

export type CatalogMedia = {
  id: string;
  kind: "image";
  source: "upload";
  url: string;
  mimeType?: string;
};

/** Resolved inclusion row for public package rendering. */
export type ResolvedPackageInclusion =
  | {
      type: "service";
      serviceId: string;
      name: string | null;
      slug: string | null;
      imageUrl: string | null;
      pax?: number;
      minutes?: number;
    }
  | {
      type: "item";
      name: string;
      quantity: number;
      unit: PackageInclusionUnit;
    }
  | { type: "note"; text: string };

export type PackageVenueSummary = {
  maxGuests: number;
  id: string;
  name: string;
  slug: string;
  location: string | null;
  locationPin?: VenuePin | null;
  imageUrl: string | null;
  fixedPricePesos: number | null;
};

/** Server-resolved references for structured package rendering. */
export type PackageDetails = {
  inclusions: ResolvedPackageInclusion[];
  venues?: PackageVenueSummary[];
  venue: PackageVenueSummary | null;
};

export type ServiceContent = {
  contents?: PackageContents;
  addons?: PackageAddon[];
  name: string;
  description: string;
  eventType?: EventType | null;
  category?: ServiceCategory | null;
  providerType?: "in_house" | "supplier";
  availableQuantity?: number | null;
  availableUnit?: string | null;
  minimumLeadDays?: number;
  pricing?: ServicePricingTerms;
  pricingMode?: "fixed" | "base_excess" | "rate";
  rateUnit?: ServiceRateUnit | null;
  galleryMediaIds?: string[];
  gallery?: CatalogGalleryImage[];
  basePriceMinor?: number | null;
  includedPax?: number | null;
  includedMinutes?: number | null;
  extraPaxRateMinor?: number | null;
  extraHourRateMinor?: number | null;
};

export type PackagePrice = {
  kind: "fixed";
  currency: "PHP";
  amountMinor: number;
};

export type PackageContent = {
  name: string;
  description: string;
  maxGuests: number;
  price: PackagePrice;
  eventType?: EventType | null;
  durationMinutes?: number | null;
  defaultDownPaymentMinor?: number | null;
  venueIds?: string[];
  venueId?: string | null;
  venueIsOptional?: boolean;
  contents?: PackageContents;
  services?: PackageServiceInput[];
  details?: PackageDetails;
  galleryMediaIds?: string[];
  gallery?: CatalogGalleryImage[];
  addons?: PackageAddon[];
};

export type CatalogPackage = Omit<PackageContent, "services"> & {
  packageType: "catalog" | "custom";
  customForBookingRequestId: string | null;
  id: string;
  slug: string;
  /** Cover image. Null displays the shared default. */
  imageUrl: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  eventType: EventType | null;
  /** Planned event length in minutes. Null when unset. */
  durationMinutes: number | null;
  /** Default down payment in centavos. Null or 0 means no default. */
  defaultDownPaymentMinor: number | null;
  /** Linked venue ID. Null when the package has no venue. */
  venueId: string | null;
  /** Whether the linked venue is optional for this package. */
  venueIsOptional: boolean;
  /** Ordered inclusions and exclusions. */
  contents: PackageContents;
  /** Version fields are present in organizer and admin responses only. */
  services: (PackageServiceCard & Partial<PackageServiceVersion>)[];
  /** Resolved inclusion names and linked venue for public rendering. */
  details?: PackageDetails;
  /** Ordered gallery images. `imageUrl` remains the cover. */
  gallery: CatalogGalleryImage[];
  /** Optional priced extras. Quotations do not price these automatically. */
  addons: PackageAddon[];
};
