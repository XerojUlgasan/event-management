import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  Badge,
  Button,
  CatalogThumbnail,
  Icon,
  ListingCard,
} from "@event-management/ui";
import type { OrganizerCatalogItem } from "@event-management/contracts/organizer-catalog";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
import {
  capacityLabel,
  organizerListingPrice,
  serviceListingLabels,
} from "../../../../lib/utils/catalog/organizer-catalog";

const labels = {
  packages: "Package",
  services: "Service",
  venues: "Venue",
  showcases: "Showcase",
};

const phoneQuery = "(max-width: 640px)";

function subscribeToWidth(listener: () => void) {
  const query = window.matchMedia(phoneQuery);
  query.addEventListener("change", listener);

  return () => query.removeEventListener("change", listener);
}

const isPhone = () => window.matchMedia(phoneQuery).matches;

export function useCatalogPhone() {
  return useSyncExternalStore(subscribeToWidth, isPhone, () => false);
}

export const listingKey = (item: OrganizerCatalogItem) =>
  `${item.collection}/${item.id}`;

function cover(item: OrganizerCatalogItem) {
  return item.imageUrl ? catalogMediaSrc(item.imageUrl) : undefined;
}

function Publication({ item }: { item: OrganizerCatalogItem }) {
  return (
    <Badge tone={item.publishedAt ? "success" : "neutral"}>
      {item.publishedAt ? "Published" : "Draft"}
    </Badge>
  );
}

function ListingDetails({
  item,
  actions,
}: {
  item: OrganizerCatalogItem;
  actions: ReactNode;
}) {
  const fields = [
    ["Price", organizerListingPrice(item)],
    ["Capacity", capacityLabel(item.maxGuests, item.collection)],
    ["Location", item.location],
    [
      "Extra rates",
      item.collection === "services" ? serviceListingLabels(item).excess : null,
    ],
  ].filter(([, value]) => value);

  return (
    <ListingCard
      variant="organizer-catalog"
      titleAs="h2"
      title={item.name}
      image={cover(item)}
      eyebrow={
        <>
          {labels[item.collection]} <Publication item={item} />
        </>
      }
      description={item.description}
      metadata={
        fields.length > 0 &&
        fields.map(([label, value]) => (
          <span key={label}>
            <small>{label}</small>
            <strong>{value}</strong>
          </span>
        ))
      }
      actions={actions}
    />
  );
}

export function CatalogListings({
  items,
  all,
  phone,
  actions,
}: {
  items: OrganizerCatalogItem[];
  all: boolean;
  phone: boolean;
  actions: (item: OrganizerCatalogItem) => ReactNode;
}) {
  const panelId = useId();
  const [selection, setSelection] = useState<string | null>();

  const selected =
    phone && selection === null
      ? undefined
      : (items.find((item) => listingKey(item) === selection) ?? items[0]);

  const details = (item: OrganizerCatalogItem) => (
    <ListingDetails
      key={listingKey(item)}
      item={item}
      actions={actions(item)}
    />
  );

  if (!phone && !all) {
    return <div className="organizer-catalog-cards">{items.map(details)}</div>;
  }

  return (
    <div className="organizer-catalog-split">
      <div
        className="organizer-catalog-rows"
        role="group"
        aria-label="Listings"
      >
        {items.map((item) => {
          const key = listingKey(item);
          const active = item === selected;
          const price = organizerListingPrice(item);

          return (
            <div className="organizer-catalog-entry" key={key}>
              <Button
                variant="plain"
                className="organizer-catalog-row"
                aria-pressed={phone ? undefined : active}
                aria-expanded={phone ? active : undefined}
                aria-controls={active ? panelId : undefined}
                onClick={(event) => {
                  setSelection(phone && active ? null : key);

                  if (phone && !active) {
                    const row = event.currentTarget;
                    requestAnimationFrame(() =>
                      row.parentElement?.scrollIntoView({ block: "nearest" }),
                    );
                  }
                }}
              >
                <CatalogThumbnail src={cover(item)} />
                <span className="organizer-catalog-summary">
                  <strong>{item.name}</strong>
                  <span>
                    {labels[item.collection]}
                    {price && " · " + price}
                  </span>
                </span>
                <Publication item={item} />
                <Icon name="chevron" size={16} />
              </Button>
              {phone && active && <div id={panelId}>{details(item)}</div>}
            </div>
          );
        })}
      </div>
      {!phone && selected && <div id={panelId}>{details(selected)}</div>}
    </div>
  );
}
