import type {
  OrganizerCatalog,
  OrganizerCatalogCollection,
  OrganizerCatalogDetail,
} from "@event-management/contracts/organizer-catalog";
import { getServerApiUrl } from "../http/api-url";

async function loadFromStorefront<T>(
  organizerSlug: string,
  suffix = "",
): Promise<T | null> {
  const url = `${getServerApiUrl()}/organizers/${encodeURIComponent(organizerSlug)}/catalog${suffix}`;
  const response = await fetch(url);

  if (response.status === 404) return null;

  if (!response.ok)
    throw new Error(`Organizer catalog request failed (${response.status})`);

  return response.json() as Promise<T>;
}

export const loadOrganizerCatalog = (slug: string) =>
  loadFromStorefront<OrganizerCatalog>(slug);

export const loadOrganizerListing = (
  slug: string,
  collection: OrganizerCatalogCollection,
  listingSlug: string,
) =>
  loadFromStorefront<OrganizerCatalogDetail>(
    slug,
    `/${collection}/${encodeURIComponent(listingSlug)}`,
  );
