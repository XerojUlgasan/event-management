import { useState, useSyncExternalStore } from "react";
import { Button } from "@event-management/ui";
import { CatalogListingCard } from "../../catalog/CatalogListingCards";
import { ShowcaseCover } from "../site/ShowcaseCard";
import {
  getDemoListings,
  storefrontCollections,
  type DemoCollection,
  type DemoListing,
} from "../../../demo/salikha/catalog";
import {
  seedOrganizers,
  type DemoOrganizer,
} from "../../../demo/salikha/organizers";
import {
  getDemoOrganizers,
  isPublicDemoOrganizer,
  subscribeDemoOrganizers,
} from "../../../lib/services/salikha/organizers";

export function OrganizerListingCard({
  organizer,
  collection,
  listing,
  showOrganizer = false,
}: {
  organizer: DemoOrganizer;
  collection: DemoCollection;
  listing: DemoListing;
  showOrganizer?: boolean;
}) {
  const href = `/o/${organizer.slug}/${collection}/${listing.slug}`;
  const organizerName = showOrganizer ? organizer.name : undefined;

  if (collection === "showcases")
    return (
      <ShowcaseCover
        title={listing.title}
        image={listing.image}
        href={href}
        organizerName={organizerName}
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
      item={{
        name: listing.title,
        description: listing.description,
        imageUrl: listing.image,
      }}
      price={listing.summary}
      organizerName={organizerName}
      action={{ href }}
    />
  );
}

export function OrganizerCatalog({
  collection,
}: {
  collection: "packages" | "services" | "showcases";
}) {
  const organizers = useSyncExternalStore(
    subscribeDemoOrganizers,
    getDemoOrganizers,
    () => seedOrganizers,
  );

  const [expanded, setExpanded] = useState(false);

  const entries = organizers
    .filter(isPublicDemoOrganizer)
    .flatMap((organizer) =>
      getDemoListings(organizer, collection).map((listing) => ({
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
        <h2 id={`${collection}-title`}>{storefrontCollections[collection]}</h2>
      </div>
      {entries.length ? (
        <div className="catalog-grid">
          {visible.map(({ organizer, listing }) => (
            <OrganizerListingCard
              key={`${organizer.id}/${listing.slug}`}
              organizer={organizer}
              collection={collection}
              listing={listing}
              showOrganizer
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
