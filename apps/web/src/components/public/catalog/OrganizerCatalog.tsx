import { CatalogListingCard } from "../../catalog/CatalogListingCards";
import { ShowcaseCover } from "../site/ShowcaseCard";
import type { StorefrontListing } from "../../../lib/data/salikha/storefront";
import { showcaseMediaSrc } from "../../../lib/data/showcases/showcases";
import { storefrontHref } from "../../../lib/services/salikha/storefront-intent";

export function storefrontListingPrice(listing: StorefrontListing) {
  if (listing.collection === "showcases") return undefined;

  if (listing.price == null) return "Price on request";

  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(listing.price);
}

export function OrganizerListingCard({
  organizerSlug,
  listing,
}: {
  organizerSlug: string;
  listing: StorefrontListing;
}) {
  const href = storefrontHref(organizerSlug, listing);

  if (listing.collection === "showcases")
    return (
      <ShowcaseCover
        title={listing.name}
        image={listing.imageUrl ? showcaseMediaSrc(listing.imageUrl) : null}
        href={href}
      />
    );

  return (
    <CatalogListingCard
      kind={listing.collection === "packages" ? "package" : "service"}
      item={{ ...listing, description: listing.description ?? "" }}
      price={storefrontListingPrice(listing)}
      secondary={
        listing.maxGuests == null
          ? undefined
          : `Up to ${listing.maxGuests} guests`
      }
      action={{ href }}
    />
  );
}
