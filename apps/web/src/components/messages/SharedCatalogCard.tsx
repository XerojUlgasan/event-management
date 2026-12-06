import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import { Badge, ListingCard } from "@event-management/ui";

type SharedItem = InquiryCatalogItem & {
  withdrawn?: boolean;
  photoUrl?: string | null;
  summary?: string | null;
  organizerName?: string | null;
};

export function SharedCatalogCard({
  item,
  organizerName,
}: {
  item: SharedItem;
  organizerName?: string | null;
}) {
  const kind = item.kind[0].toUpperCase() + item.kind.slice(1);

  return (
    <ListingCard
      title={item.name}
      titleAs="span"
      image={item.photoUrl}
      eyebrow={`${item.organizerName || organizerName || "Organizer"} · ${kind}`}
      description={item.summary}
      badge={
        item.withdrawn ? (
          <Badge tone="warning">Listing withdrawn</Badge>
        ) : undefined
      }
      metadata={
        item.kind === "venue"
          ? "Suggested venue · Availability pending"
          : "Shared option · Availability pending"
      }
    />
  );
}
