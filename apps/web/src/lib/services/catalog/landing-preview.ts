import {
  catalogCollectionSchema,
  type OrganizerCatalog,
  type OrganizerCatalogCollection,
} from "@event-management/contracts/organizer-catalog";
import type { DirectoryOrganizer } from "../../data/catalog/public-discovery";
import {
  capacityLabel,
  discoveryListings,
  organizerListingPrice,
  serviceListingLabels,
} from "../../utils/catalog/organizer-catalog";

function newestWork(items: OrganizerCatalog["items"]) {
  return items
    .filter((item) => item.collection === "showcases")
    .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
}

// Only vary the starting point for larger catalogs. Keep the full order of
// shorter lists and give organizers alternating turns as in public discovery.
function previewListings(
  catalogs: OrganizerCatalog[],
  collection: OrganizerCatalogCollection,
) {
  const limit = collection === "showcases" ? 3 : 5;

  const samples = catalogs.map(({ organizer, items }, index) => {
    const published =
      collection === "showcases"
        ? newestWork(items)
        : items.filter((item) => item.collection === collection);

    const offset =
      published.length > limit
        ? Math.floor((index * published.length) / catalogs.length)
        : 0;

    return {
      organizer,
      items: [...published.slice(offset), ...published.slice(0, offset)],
    };
  });

  return discoveryListings(samples, collection).slice(0, limit);
}

export function landingPreview(catalogs: OrganizerCatalog[]) {
  return catalogCollectionSchema.options.map((collection) => ({
    collection,
    entries: previewListings(catalogs, collection).map(
      ({ organizer, listing }) => ({
        name: listing.name,
        organizer: organizer.name,
        imageUrl: listing.imageUrl,
        href: `/o/${encodeURIComponent(organizer.slug)}/${collection}/${encodeURIComponent(listing.slug)}`,
        price: organizerListingPrice(listing),
        detail:
          collection === "services"
            ? serviceListingLabels(listing).excess
            : (capacityLabel(listing.maxGuests, collection) ??
              listing.location),
        guests: listing.maxGuests,
      }),
    ),
  }));
}

export type LandingSection = ReturnType<typeof landingPreview>[number];

export type LandingEntry = LandingSection["entries"][number];

export function organizerHighlights(
  organizers: DirectoryOrganizer[],
  catalogs: OrganizerCatalog[],
) {
  const portfolio = new Map(
    catalogs.map(({ organizer, items }) => [
      organizer.slug,
      newestWork(items).filter((item) => item.imageUrl),
    ]),
  );

  return organizers.map(
    ({ slug, name, description, location, imageUrl }, index) => {
      const photos = portfolio.get(slug) ?? [];

      return {
        href: `/o/${encodeURIComponent(slug)}`,
        name,
        description,
        location,
        imageUrl: photos.length
          ? photos[index % photos.length].imageUrl
          : imageUrl,
      };
    },
  );
}
