import { Badge, Button, ListingCard } from "@event-management/ui";
import type { MouseEventHandler } from "react";
import {
  packageImageSrc,
  type PublicPackage,
} from "../../lib/data/catalog/packages";
import type { PublicService } from "../../lib/data/catalog/services";
import {
  priceLabel,
} from "../../lib/utils/formatting/money";
import { serviceListingLabels } from "../../lib/utils/catalog/organizer-catalog";

type CardAction =
  | { href: string }
  | { onPreview: MouseEventHandler<HTMLButtonElement>; compact?: boolean };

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
  const interaction =
    "href" in action
      ? {
          link: {
            href: action.href,
            cue: (
              <>
                View {kind} <span>↗</span>
              </>
            ),
          },
        }
      : action.compact
        ? { preview: { label: `Open ${item.name}`, onClick: action.onPreview } }
        : {
            description: item.description,
            actions: (
              <Button variant="secondary" onClick={action.onPreview}>
                View {kind} <span aria-hidden="true">↗</span>
              </Button>
            ),
          };

  return (
    <ListingCard
      variant="catalog"
      title={item.name}
      image={packageImageSrc(item.imageUrl)}
      eyebrow={organizerName ?? `Event ${kind}`}
      metadata={
        (price || secondary) && (
          <>
            {price && <span>{price}</span>}
            {secondary && <span>{secondary}</span>}
          </>
        )
      }
      badge={item.eventType && <Badge tone="neutral">{item.eventType}</Badge>}
      {...interaction}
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
      secondary={`${item.maxGuests} guests included`}
      action={action}
    />
  );
}

export function ServiceCard({
  item,
  ...action
}: { item: PublicService } & CardAction) {
  const pricing = serviceListingLabels(item);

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
