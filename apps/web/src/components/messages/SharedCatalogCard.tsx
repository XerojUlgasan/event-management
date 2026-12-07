import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import type { ChatMessage } from "@event-management/contracts/messages";
import { Badge, ListingCard } from "@event-management/ui";
import { catalogMediaSrc } from "../../lib/data/catalog/media";

type SharedItem =
  InquiryCatalogItem | NonNullable<ChatMessage["sharedCatalog"]>;

export function SharedCatalogCard({
  item,
  organizerName,
}: {
  item: SharedItem;
  organizerName?: string | null;
}) {
  const sent = "withdrawn" in item;
  const kind = item.kind[0].toUpperCase() + item.kind.slice(1);

  return (
    <ListingCard
      title={item.name}
      titleAs="span"
      image={item.photoUrl && catalogMediaSrc(item.photoUrl)}
      link={
        sent && !item.withdrawn && item.url
          ? {
              href: item.url,
              cue: `View ${item.kind}`,
              label: `View ${item.kind}: ${item.name}`,
            }
          : undefined
      }
      eyebrow={`${item.organizerName || organizerName || "Organizer"} · ${kind}`}
      description={item.summary}
      badge={
        sent && item.withdrawn ? (
          <Badge tone="warning">Listing withdrawn</Badge>
        ) : undefined
      }
      metadata={
        !sent
          ? "Listing preview · Availability pending"
          : item.kind === "venue"
            ? "Suggested venue · Availability pending"
            : "Shared option · Availability pending"
      }
    />
  );
}
