import type { OrganizerCatalogItem } from "@event-management/contracts/organizer-catalog";
import type { PackageReferences } from "../../../components/catalog/PackageContentsFields";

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
