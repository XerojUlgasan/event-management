import type {
  OrganizerCatalog,
  OrganizerCatalogCollection,
  OrganizerCatalogItem,
} from "@event-management/contracts/organizer-catalog";
import { priceLabel, servicePricingLabels } from "../formatting/money";

export function organizerListingPrice(item: OrganizerCatalogItem) {
  if (item.collection === "packages" && item.pricePesos !== null)
    return priceLabel({ amountMinor: 100 * item.pricePesos });

  if (item.collection === "services")
    return servicePricingLabels({
      fixedPricePesos: item.pricePesos,
      hourlyRatePesos: item.hourlyRatePesos,
      includedHours: item.includedHours,
    }).price;

  return undefined;
}

export const capacityLabel = (maxGuests: number | null) =>
  maxGuests === null ? undefined : `Up to ${maxGuests} guests`;

export type DiscoveryListing = {
  organizer: OrganizerCatalog["organizer"];
  listing: OrganizerCatalogItem;
};

export function discoveryListings(
  catalogs: OrganizerCatalog[],
  collection: OrganizerCatalogCollection,
): DiscoveryListing[] {
  return catalogs
    .flatMap(({ organizer, items }) =>
      items
        .filter((listing) => listing.collection === collection)
        .map((listing, position) => ({ organizer, listing, position })),
    )
    .sort((a, b) => a.position - b.position);
}
