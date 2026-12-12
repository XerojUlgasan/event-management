import { collectPublicOrganizerCatalogs } from "../../services/catalog/public-discovery";
import { loadOrganizerCatalog } from "./load-organizer-catalog";
import { loadOrganizerDirectory } from "./load-organizer-directory";

export async function loadPublicDiscovery() {
  const organizers = await loadOrganizerDirectory().catch(() => null);

  const { catalogs, catalogFailed } = await collectPublicOrganizerCatalogs(
    organizers ?? [],
    loadOrganizerCatalog,
  );

  return { organizers, catalogs, catalogFailed: !organizers || catalogFailed };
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
