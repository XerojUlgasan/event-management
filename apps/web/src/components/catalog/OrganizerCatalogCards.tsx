import { CatalogListingCard } from "./CatalogListingCards";
import { ShowcaseCover } from "../public/site/ShowcaseCard";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import {
  capacityLabel,
  organizerListingPrice,
  serviceListingLabels,
  type DiscoveryListing,
} from "../../lib/utils/catalog/organizer-catalog";

function OrganizerListingCard({ organizer, listing }: DiscoveryListing) {
  const { collection } = listing;
  const href = `/o/${encodeURIComponent(organizer.slug)}/${collection}/${encodeURIComponent(listing.slug)}`;

  if (collection === "showcases")
    return (
      <ShowcaseCover
        title={listing.name}
        image={listing.imageUrl ? catalogMediaSrc(listing.imageUrl) : null}
        href={href}
        organizerName={organizer.name}
      />
    );

  const kind = {
    packages: "package",
    services: "service",
    venues: "venue",
  } as const;

  const secondary = [
    listing.location,
    capacityLabel(listing.maxGuests, listing.collection),
    listing.collection === "services"
      ? serviceListingLabels(listing).excess
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <CatalogListingCard
      kind={kind[collection]}
      item={listing}
      price={organizerListingPrice(listing)}
      secondary={secondary}
      organizerName={organizer.name}
      action={{ href }}
    />
  );
}

export function OrganizerCatalogCards({
  entries,
}: {
  entries: DiscoveryListing[];
}) {
  return (
    <div className="catalog-grid">
      {entries.map(({ organizer, listing }) => (
        <OrganizerListingCard
          key={`${organizer.id}/${listing.slug}`}
          organizer={organizer}
          listing={listing}
        />
      ))}
    </div>
  );
}
