import {
  getPackage,
  getPackages,
  type PublicPackage,
} from "../../data/catalog/packages";
import {
  getService,
  getServices,
  type PublicService,
} from "../../data/catalog/services";
import { getPublicOrganizerDirectory } from "../../data/catalog/public-discovery";
import {
  getStorefrontCatalog,
  type StorefrontListing,
} from "../../data/salikha/storefront";
import type { InquirySelection } from "../salikha/storefront-intent";

// The manual submission endpoint always uses the initial organizer.
const initialOrganizerId = "00000000-0000-4000-8000-000000000001";

export function manualPackageListing(
  item: PublicPackage,
): StorefrontListing & { updatedAt: string } {
  return {
    ...item,
    collection: "packages",
    pricePesos: item.price.amountMinor / 100,
  };
}

function manualServiceListing(
  item: PublicService,
): StorefrontListing & { updatedAt: string } {
  return { ...item, collection: "services", pricePesos: item.fixedPricePesos };
}

async function loadPages<T>(
  load: (cursor?: string) => Promise<{ items: T[]; nextCursor: string | null }>,
) {
  const items: T[] = [];
  let cursor: string | undefined;

  do {
    const page = await load(cursor);
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);

  return items;
}

export async function loadManualBookingCatalog() {
  const directory = await getPublicOrganizerDirectory().catch(() => []);

  const organizer = directory.find((entry) => entry.id === initialOrganizerId);

  if (organizer) {
    const catalog = await getStorefrontCatalog(organizer.slug).catch(
      () => null,
    );

    if (catalog?.organizer.id === initialOrganizerId)
      return { items: catalog.items, venuesAvailable: true };
  }

  const [packages, services] = await Promise.all([
    loadPages(async (cursor) => {
      const page = await getPackages({ cursor, forBookingRequest: true });

      return {
        items: page.packages.map(manualPackageListing),
        nextCursor: page.nextCursor,
      };
    }),
    loadPages(async (cursor) => {
      const page = await getServices({ cursor, forBookingRequest: true });

      return {
        items: page.services.map(manualServiceListing),
        nextCursor: page.nextCursor,
      };
    }),
  ]);

  return { items: [...packages, ...services], venuesAvailable: false };
}

export async function resolveManualSelection(
  item: StorefrontListing,
): Promise<{ selection: InquirySelection; listing: StorefrontListing }> {
  if (item.collection === "venues")
    return { selection: { id: item.id, name: item.name }, listing: item };

  const listing =
    item.collection === "packages"
      ? manualPackageListing(await getPackage(item.id))
      : manualServiceListing(await getService(item.id));
  const { id, name, updatedAt } = listing;

  return { selection: { id, name, updatedAt }, listing };
}
