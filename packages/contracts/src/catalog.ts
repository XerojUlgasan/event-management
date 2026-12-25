import type { EventType } from "./catalog-filters.js";
import type { CatalogGalleryImage } from "./catalog-media.js";
import type {
  PackageAddon,
  PackageContents,
  PackageInclusionUnit,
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

export const MAX_PACKAGE_ADDON_SERVICES = 100;

export const MAX_CATALOG_SECTIONS = 20;
export const MAX_CATALOG_WIDGETS = 100;
export const MAX_WIDGET_MARKDOWN_LENGTH = 20000;
export const CATALOG_COLUMNS = 24;
export const LEGACY_CATALOG_COLUMNS = 12;

export type CatalogMedia = {
  id?: string;
  kind: "image" | "video";
  source: "upload" | "sample";
  url: string;
  mimeType?: string;
};

export type CatalogServicePreview = {
  id: string;
  slug: string;
  name: string;
  description: string;
  /** Dedicated card thumbnail. Null displays the shared default. */
  imageUrl: string | null;
};

export type CatalogPackagePreview = CatalogServicePreview;

export type CatalogWidget = {
  id: string;
  type: "photo" | "markdown" | "video" | "service" | "package";
  x: number;
  y: number;
  w: number;
  h: number;
  markdown: string;
  media: CatalogMedia | null;
  alt: string;
  caption: string;
  autoplay: boolean;
  serviceId?: string | null;
  serviceTerms?: IncludedServiceTerms;
  service?: CatalogServicePreview | null;
  packageId?: string | null;
  package?: CatalogPackagePreview | null;
};

export type CatalogSection = {
  id: string;
  title: string;
  /** Omitted means legacy 12-column layout; only the current width is stored. */
  columns?: typeof CATALOG_COLUMNS;
  widgets: CatalogWidget[];
};

export type ServicePricing = {
  hourlyRatePesos: number | null;
  fixedPricePesos: number | null;
  includedHours: number | null;
};

export type IncludedServiceTerms = {
  includedHours: number | null;
  hourlyRatePesos: number | null;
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
  id: string;
  name: string;
  slug: string;
  location: string | null;
  imageUrl: string | null;
  fixedPricePesos: number | null;
};

/** Server-resolved references for structured package rendering. */
export type PackageDetails = {
  inclusions: ResolvedPackageInclusion[];
  venue: PackageVenueSummary | null;
};

export type PackageAddonService = ServicePricing & {
  id: string;
  serviceId: string;
  service?: CatalogServicePreview | null;
};

export type ServiceContent = ServicePricing & {
  name: string;
  description: string;
  sections: CatalogSection[];
  eventType?: EventType | null;
  category?: ServiceCategory | null;
  providerType?: "in_house" | "supplier";
  availableQuantity?: number | null;
  availableUnit?: string | null;
  minimumLeadDays?: number;
  pricing?: ServicePricingTerms;
  pricingMode?: "fixed" | "base_excess" | "rate";
  rateUnit?: ServiceRateUnit | null;
  minimumPax?: number | null;
  galleryMediaIds?: string[];
  gallery?: CatalogGalleryImage[];
  basePriceMinor?: number | null;
  includedPax?: number | null;
  includedMinutes?: number | null;
  extraPaxRateMinor?: number | null;
  extraHourRateMinor?: number | null;
  maximumPax?: number | null;
  maximumMinutes?: number | null;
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
  sections: CatalogSection[];
  eventType?: EventType | null;
  durationMinutes?: number | null;
  defaultDownPaymentMinor?: number | null;
  venueId?: string | null;
  venueIsOptional?: boolean;
  contents?: PackageContents;
  details?: PackageDetails;
  galleryMediaIds?: string[];
  gallery?: CatalogGalleryImage[];
  addons?: PackageAddon[];
};

export type CatalogPackage = PackageContent & {
  packageType: "catalog" | "custom";
  customForBookingRequestId: string | null;
  id: string;
  slug: string;
  /** Dedicated card thumbnail. Canvas photos do not supply a fallback. */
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
  /** Ordered inclusions and exclusions replacing canvas service widgets. */
  contents: PackageContents;
  /** Resolved inclusion names and linked venue for public rendering. */
  details?: PackageDetails;
  /** Ordered gallery images. `imageUrl` remains the cover. */
  gallery: CatalogGalleryImage[];
  /** Optional priced extras. Quotations do not price these automatically. */
  addons: PackageAddon[];
};
