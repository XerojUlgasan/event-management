import {
  getDemoListings,
  type DemoCollection,
  type DemoListing,
} from "../../../demo/salikha/catalog";
import { getDemoOrganizers, updateDemoOrganizer } from "./organizers";

function changeListings(
  organizerId: string,
  collection: DemoCollection,
  change: (listings: DemoListing[]) => DemoListing[],
) {
  const organizer = getDemoOrganizers().find(({ id }) => id === organizerId);

  if (!organizer || organizer.suspended)
    throw new Error("This workspace cannot edit its catalog.");

  updateDemoOrganizer(organizerId, {
    catalog: {
      ...organizer.catalog,
      [collection]: change(getDemoListings(organizer, collection)),
    },
  });
}

export function saveDemoListing(
  organizerId: string,
  collection: DemoCollection,
  listing: Omit<DemoListing, "slug">,
  existingSlug?: string,
) {
  changeListings(organizerId, collection, (listings) => {
    if (existingSlug) {
      if (!listings.some(({ slug }) => slug === existingSlug))
        throw new Error("This listing was removed. Reopen your catalog.");

      return listings.map((current) =>
        current.slug === existingSlug
          ? { ...current, ...listing, slug: existingSlug }
          : current,
      );
    }

    const base =
      listing.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "listing";

    const used = new Set(listings.map(({ slug }) => slug));

    let slug = base;

    for (let suffix = 2; used.has(slug); suffix++) slug = `${base}-${suffix}`;

    return [...listings, { ...listing, slug }];
  });
}

export function removeDemoListing(
  organizerId: string,
  collection: DemoCollection,
  slug: string,
) {
  changeListings(organizerId, collection, (listings) =>
    listings.filter((listing) => listing.slug !== slug),
  );
}
