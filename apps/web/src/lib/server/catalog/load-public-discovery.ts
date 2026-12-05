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
