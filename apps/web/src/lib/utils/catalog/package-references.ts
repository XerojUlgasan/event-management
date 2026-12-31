import type { OrganizerCatalogItem } from "@event-management/contracts/organizer-catalog";
import type {
  PackageAddon,
  ServicePricingTerms,
} from "@event-management/contracts/catalog-service-terms";

export type PackageReferenceOption = {
  id: string;
  name: string;
  imageUrl?: string | null;
  location?: string | null;
  maxGuests?: number | null;
  priceLabel?: string;
  includedMinutes?: number | null;
};

export type PackageServiceReference = PackageReferenceOption & {
  /** Latest version. A newly added service pins it. */
  serviceVersionId: string;
  standalone: ServicePricingTerms;
  addons?: PackageAddon[];
};

export type PackageReferences = {
  services: PackageServiceReference[];
  venues: PackageReferenceOption[];
};

/** Service and venue choices for the package editor. */
export function packageReferenceOptions(
  items: OrganizerCatalogItem[],
  priceLabel?: (item: OrganizerCatalogItem) => string,
): PackageReferences {
  const option = (item: OrganizerCatalogItem) => ({
    id: item.id,
    name: item.name,
    imageUrl: item.imageUrl,
    location: item.location,
    maxGuests: item.maxGuests,
    ...(priceLabel ? { priceLabel: priceLabel(item) } : {}),
  });

  return {
    services: items.flatMap((item) =>
      item.collection === "services" && item.serviceVersionId && item.pricing
        ? [
            {
              ...option(item),
              serviceVersionId: item.serviceVersionId,
              standalone: item.pricing,
              addons: item.serviceAddons,
            },
          ]
        : [],
    ),
    venues: items
      .filter((item) => item.collection === "venues")
      .map((item) => ({
        ...option(item),
        includedMinutes: item.includedMinutes,
      })),
  };
}
