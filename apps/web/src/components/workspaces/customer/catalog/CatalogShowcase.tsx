import { useState } from "react";
import {
  ActionLink,
  Button,
  CatalogThumbnail,
  Dialog,
  Icon,
} from "@event-management/ui";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
import {
  keyOf,
  listingName,
  listingType,
  offerFor,
  type Product,
  type Setup,
} from "../../../../lib/utils/catalog/customer-discovery";

export function Photo({ src }: { src?: string | null }) {
  return <CatalogThumbnail src={src && catalogMediaSrc(src)} />;
}

export function CatalogShowcase({
  setups,
  open,
  view,
}: {
  setups: Setup[];
  open: (setup: Setup) => void;
  view: (product: Product) => void;
}) {
  const [slide, setSlide] = useState(0);

  if (!setups.length) return null;

  const index = slide % setups.length;
  const setup = setups[index];
  const {
    listing,
    links,
    catalog: { organizer },
  } = setup;

  const photos = (listing.showcasePhotos ?? []).filter(
    (src) => src !== listing.imageUrl,
  );

  const sides = [
    ...links.filter((l) => l.listing.collection !== "packages"),
    ...links.filter((l) => l.listing.collection === "packages"),
  ].slice(0, 2);

  const count = Math.min(2, Math.max(sides.length, photos.length));

  return (
    <section
      className="discovery-hero"
      aria-label="Organizer showcase"
      aria-roledescription="carousel"
      data-sides={count}
    >
      <div className="discovery-cover">
        <Photo src={listing.imageUrl} />
        <div className="discovery-story" aria-live="polite">
          <span>
            <Icon name="spark" size={18} /> Organizer showcase
          </span>
          <h2>{listing.name}</h2>
          <p>
            {organizer.name}
            {organizer.profile?.location &&
              "  ·  " + organizer.profile.location}
          </p>
          <Button variant="plain" onClick={() => open(setup)}>
            View this setup <Icon name="arrowUpRight" size={17} />
          </Button>
        </div>
      </div>
      {Array.from({ length: count }, (_, i) => {
        const target = sides[i];

        return (
          <div key={i} className="discovery-side">
            <Photo src={target?.listing.imageUrl ?? photos[i]} />
            {target && (
              <Button
                variant="plain"
                aria-label={"Open " + target.listing.name}
                onClick={() => view(target)}
              >
                <span>
                  <Icon name="plus" size={17} />
                </span>
                <strong>{listingName(target.listing)}</strong>
              </Button>
            )}
          </div>
        );
      })}
      {setups.length > 1 && (
        <div className="discovery-arrows">
          <span aria-hidden="true">
            {Array.from({ length: Math.min(3, setups.length) }, (_, i) => (
              <i key={i} className={i === index % 3 ? "on" : ""} />
            ))}
          </span>
          <Button
            variant="plain"
            aria-label="Previous showcase"
            onClick={() =>
              setSlide((index + setups.length - 1) % setups.length)
            }
          >
            <Icon name="chevronLeft" size={19} />
          </Button>
          <Button
            variant="plain"
            aria-label="Next showcase"
            onClick={() => setSlide((index + 1) % setups.length)}
          >
            <Icon name="chevron" size={19} />
          </Button>
        </div>
      )}
    </section>
  );
}

export function ProductRow({
  product,
  view,
  remove,
}: {
  product: Product;
  view: (p: Product) => void;
  remove?: () => void;
}) {
  const { listing, catalog } = product;
  const { price, capacity } = offerFor(product, 0);

  return (
    <div className="discovery-row">
      <Button variant="plain" onClick={() => view(product)}>
        <Photo src={listing.imageUrl} />
        <span>
          <small>
            {listingType(listing)}
            {remove && " · " + catalog.organizer.name}
          </small>
          <strong>{listing.name}</strong>
          <small>{[price, capacity].filter(Boolean).join(" · ")}</small>
        </span>
        <Icon name="chevron" size={16} />
      </Button>
      {remove && (
        <Button
          variant="plain"
          className="discovery-remove"
          aria-label={"Remove " + listing.name + " from saved"}
          onClick={remove}
        >
          <Icon name="heart" size={21} />
        </Button>
      )}
    </div>
  );
}

export function SetupDialog({
  setup,
  onClose,
  view,
}: {
  setup: Setup;
  onClose: () => void;
  view: (product: Product) => void;
}) {
  const {
    listing,
    links,
    catalog: { organizer },
  } = setup;
  const photos = [
    ...new Set(
      [listing.imageUrl, ...(listing.showcasePhotos ?? [])].filter(Boolean),
    ),
  ].slice(0, 3);

  return (
    <Dialog
      title="Organizer showcase"
      className="discovery-dialog"
      onClose={onClose}
    >
      <div className="discovery-triptych">
        {photos.map((src) => (
          <Photo key={src} src={src} />
        ))}
      </div>
      <div className="discovery-body">
        <h3>{listing.name}</h3>
        <small>
          {[organizer.name, organizer.profile?.location]
            .filter(Boolean)
            .join(" · ")}
        </small>
        <p>{listing.description}</p>
        {!!links.length && (
          <>
            <h4>In this setup</h4>
            {links.map((product) => (
              <ProductRow key={keyOf(product)} product={product} view={view} />
            ))}
          </>
        )}
        <ActionLink href={"/o/" + encodeURIComponent(organizer.slug)}>
          Explore {organizer.name}
        </ActionLink>
      </div>
    </Dialog>
  );
}
