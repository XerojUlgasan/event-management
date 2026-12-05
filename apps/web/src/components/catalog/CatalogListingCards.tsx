import { Badge, Button, ListingCard } from "@event-management/ui";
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

export function CatalogListingCard({
  kind,
  item,
  price,
  secondary,
  organizerName,
  action,
}: {
  kind: "package" | "service" | "venue";
  item: Pick<PublicService, "name" | "description" | "imageUrl"> &
    Partial<Pick<PublicService, "eventType">>;
  price?: string;
  secondary?: string;
  organizerName?: string;
  action: CardAction;
}) {
  const preview = "onPreview" in action ? action.onPreview : undefined;

  return (
    <ListingCard
      variant="catalog"
      title={item.name}
      image={packageImageSrc(item.imageUrl)}
      eyebrow={organizerName ?? `Event ${kind}`}
      description={preview ? item.description : undefined}
      metadata={
        (price || secondary) && (
          <>
            {price && <span>{price}</span>}
            {secondary && <span>{secondary}</span>}
          </>
        )
      }
      badge={item.eventType && <Badge tone="neutral">{item.eventType}</Badge>}
      link={
        "href" in action
          ? {
              href: action.href,
              cue: (
                <>
                  View {kind} <span>↗</span>
                </>
              ),
            }
          : undefined
      }
      actions={
        preview && (
          <Button variant="secondary" onClick={preview}>
            View {kind} <span aria-hidden="true">↗</span>
          </Button>
        )
      }
    />
  );
}

export function PackageCard({
  item,
  ...action
}: { item: PublicPackage } & CardAction) {
  return (
    <CatalogListingCard
      kind="package"
      item={item}
      price={priceLabel(item.price)}
      secondary={`Up to ${item.maxGuests} guests`}
      action={action}
    />
  );
}

export function ServiceCard({
  item,
  ...action
}: { item: PublicService } & CardAction) {
  const pricing = servicePricingLabels(item);

  return (
    <CatalogListingCard
      kind="service"
      item={item}
      price={pricing.price}
      secondary={pricing.excess ?? undefined}
      action={action}
    />
  );
}
