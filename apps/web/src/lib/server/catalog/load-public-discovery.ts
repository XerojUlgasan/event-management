import type {
  OrganizerCatalog,
  OrganizerCatalogCollection,
  OrganizerCatalogItem,
} from "@event-management/contracts/organizer-catalog";
import { loadOrganizerCatalog } from "./load-organizer-catalog";
import { loadOrganizerDirectory } from "./load-organizer-directory";

export type DiscoveryListing = {
  organizer: OrganizerCatalog["organizer"];
  listing: OrganizerCatalogItem;
};

export async function loadPublicDiscovery() {
  const organizers = await loadOrganizerDirectory().catch(() => null);

  const results = await Promise.allSettled(
    (organizers ?? []).map(({ slug }) => loadOrganizerCatalog(slug)),
  );

  const catalogs = results.flatMap((result) =>
    result.status === "fulfilled" && result.value ? [result.value] : [],
  );

  return {
    organizers,
    catalogs,
    catalogFailed:
      !organizers || results.some((result) => result.status === "rejected"),
  };
}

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

export async function loadCatalogInquiry(
  collection: "packages" | "services",
  id: string,
) {
  const { catalogs } = await loadPublicDiscovery();

  for (const { organizer, items } of catalogs) {
    const listing = items.find(
      (item) => item.collection === collection && item.id === id,
    );

    if (listing) return { organizer, items, listing };
  }

  return null;
}
