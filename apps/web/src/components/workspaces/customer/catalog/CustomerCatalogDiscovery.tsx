import { useEffect, useState } from "react";
import { Button, Icon } from "@event-management/ui";
import {
  getPublicOrganizerCatalog,
  getPublicOrganizerDirectory,
} from "../../../../lib/data/catalog/public-discovery";
import { collectPublicOrganizerCatalogs } from "../../../../lib/services/catalog/public-discovery";
import {
  listingName,
  type Offer,
} from "../../../../lib/utils/catalog/customer-discovery";
import { Photo } from "./CatalogShowcase";

async function loadDiscovery() {
  const organizers = await getPublicOrganizerDirectory();
  const result = await collectPublicOrganizerCatalogs(
    organizers,
    getPublicOrganizerCatalog,
  );

  return { organizers, ...result };
}

export function useDiscovery() {
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<Awaited<
    ReturnType<typeof loadDiscovery>
  > | null>();
  useEffect(() => {
    let active = true;
    void loadDiscovery().then(
      (result) => {
        if (active) setData(result);
      },
      () => {
        if (active) setData(null);
      },
    );

    return () => {
      active = false;
    };
  }, [attempt]);

  return {
    data,
    retry() {
      setData(undefined);
      setAttempt((value) => value + 1);
    },
  };
}

export function OfferCard({
  row,
  saved,
  toggle,
  view,
}: {
  row: Offer;
  saved: boolean;
  toggle: () => void;
  view: () => void;
}) {
  const {
    listing,
    price,
    location,
    capacity,
    extra,
    highlights,
    catalog: { organizer },
  } = row;

  return (
    <article className="discovery-card">
      <div className="discovery-art">
        <Photo src={listing.imageUrl} />
        {listing.eventType && (
          <span className="discovery-tag">
            <Icon
              name={
                listing.eventType === "Corporate"
                  ? "card"
                  : listing.eventType === "Wedding"
                    ? "heart"
                    : "spark"
              }
              size={14}
            />
            {listing.eventType}
          </span>
        )}
      </div>
      <h3>
        <Button
          variant="plain"
          aria-label={"Open " + listing.name}
          aria-haspopup="dialog"
          onClick={view}
        >
          {listingName(listing)}
        </Button>
      </h3>
      <Button
        variant="plain"
        className="discovery-heart"
        aria-label={(saved ? "Unsave " : "Save ") + listing.name}
        aria-pressed={saved}
        onClick={toggle}
      >
        <Icon name="heart" size={22} />
      </Button>
      <p>
        <strong>{organizer.name}</strong>
        {location && <span>{location.split(",")[0]}</span>}
      </p>
      {highlights && <p className="discovery-highlights">{highlights}</p>}
      <div className="discovery-rate">
        <b>
          {price}
          {extra && " est."}
        </b>
        {capacity && (
          <span>
            <Icon name="users" size={14} />
            {capacity}
          </span>
        )}
      </div>
      {extra && <small>{extra}</small>}
    </article>
  );
}
