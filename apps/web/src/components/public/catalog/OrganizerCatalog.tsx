import { useState } from "react";
import { Button } from "@event-management/ui";
import { CatalogListingCard } from "../../catalog/CatalogListingCards";
import { ShowcaseCover } from "../site/ShowcaseCard";
import {
  catalogCollections,
  type OrganizerCatalog as Catalog,
  type OrganizerCatalogItem,
} from "@event-management/contracts/organizer-catalog";
import { catalogMediaSrc } from "../../../lib/data/catalog/media";
import {
  capacityLabel,
  organizerListingPrice,
} from "../../../lib/utils/catalog/organizer-catalog";

function OrganizerListingCard({
  organizer,
  listing,
}: {
  organizer: Catalog["organizer"];
  listing: OrganizerCatalogItem;
}) {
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

  return (
    <CatalogListingCard
      kind={kind[collection]}
      item={listing}
      price={organizerListingPrice(listing)}
      secondary={capacityLabel(listing.maxGuests)}
      organizerName={organizer.name}
      action={{ href }}
    />
  );
}

export function OrganizerCatalog({
  catalogs,
  collection,
}: {
  catalogs: Catalog[];
  collection: OrganizerCatalogItem["collection"];
}) {
  const [expanded, setExpanded] = useState(false);

  const entries = catalogs.flatMap(({ organizer, items }) =>
    items
      .filter((listing) => listing.collection === collection)
      .map((listing) => ({
        organizer,
        listing,
      })),
  );

  const visible = expanded ? entries : entries.slice(0, 3);

  return (
    <section
      className="salikha-wrap salikha-section salikha-catalog"
      id={collection}
      aria-labelledby={`${collection}-title`}
    >
      <div className="salikha-section-header">
        <h2 id={`${collection}-title`}>{catalogCollections[collection]}</h2>
      </div>
      {entries.length ? (
        <div className="catalog-grid">
          {visible.map(({ organizer, listing }) => (
            <OrganizerListingCard
              key={`${organizer.id}/${listing.slug}`}
              organizer={organizer}
              listing={listing}
            />
          ))}
        </div>
      ) : (
        <p className="salikha-empty">
          No {collection} have been published yet.
        </p>
      )}
      {entries.length > 3 && (
        <Button
          variant="secondary"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show fewer" : "View all"} {collection}
        </Button>
      )}
    </section>
  );
}
