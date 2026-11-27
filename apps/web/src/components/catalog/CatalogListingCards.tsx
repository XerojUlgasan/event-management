import { Button, CatalogThumbnail } from "@event-management/ui";
import type { MouseEventHandler } from "react";
import {
  packageImageSrc,
  type PublicPackage,
} from "../../lib/data/catalog/packages";
import type { PublicService } from "../../lib/data/catalog/services";
import {
  priceLabel,
  servicePricingLabels,
} from "../../lib/utils/formatting/money";

type CardAction =
  { href: string } | { onPreview: MouseEventHandler<HTMLButtonElement> };

function CatalogListingCard({
  kind,
  item,
  price,
  secondary,
  action,
  organizer,
}: {
  kind: "package" | "service";
  item: Pick<PublicService, "name" | "description" | "imageUrl" | "eventType">;
  price: string;
  secondary?: string;
  action: CardAction;
  organizer?: string;
}) {
  const link = "href" in action;
  const actionLabel = (
    <>
      View {kind} <span aria-hidden="true">↗</span>
    </>
  );
  const content = (
    <>
      <div className="catalog-card-image">
        <CatalogThumbnail src={packageImageSrc(item.imageUrl, organizer)} />
        {item.eventType && (
          <span className="catalog-card-event-badge">{item.eventType}</span>
        )}
      </div>
      <div className="catalog-card-body">
        <span className="catalog-card-kicker">Event {kind}</span>
        <h3>{item.name}</h3>
        <p>{item.description}</p>
        <div className="catalog-card-meta">
          <span>{price}</span>
          {secondary && <span>{secondary}</span>}
        </div>
        {link ? (
          <span className="button button-secondary catalog-card-action">
            {actionLabel}
          </span>
        ) : (
          <Button
            variant="secondary"
            className="catalog-card-action"
            onClick={action.onPreview}
          >
            {actionLabel}
          </Button>
        )}
      </div>
    </>
  );

  return (
    <article className="catalog-card">
      {link ? <a href={action.href}>{content}</a> : content}
    </article>
  );
}

export function PackageCard({
  item,
  organizer,
  ...action
}: { item: PublicPackage; organizer?: string } & CardAction) {
  return (
    <CatalogListingCard
      kind="package"
      item={item}
      price={priceLabel(item.price)}
      secondary={`Up to ${item.maxGuests} guests`}
      action={action}
      organizer={organizer}
    />
  );
}

export function ServiceCard({
  item,
  organizer,
  ...action
}: { item: PublicService; organizer?: string } & CardAction) {
  const pricing = servicePricingLabels(item);

  return (
    <CatalogListingCard
      kind="service"
      item={item}
      price={pricing.price}
      secondary={pricing.excess ?? undefined}
      action={action}
      organizer={organizer}
    />
  );
}
