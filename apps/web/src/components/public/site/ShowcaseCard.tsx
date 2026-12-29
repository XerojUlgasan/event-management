import type { ShowcaseRecord } from "@event-management/contracts/showcase";
import { ListingCard } from "@event-management/ui";
import { showcaseMediaSrc } from "../../../lib/data/showcases/showcases";

function countLabel(media: ShowcaseRecord["media"]): string {
  const photos = media.filter((m) => m.kind === "image").length;

  const videos = media.filter((m) => m.kind === "video").length;

  return [
    photos ? `${photos} photo${photos === 1 ? "" : "s"}` : "",
    videos ? `${videos} video${videos === 1 ? "" : "s"}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function ShowcaseCard({ item }: { item: ShowcaseRecord }) {
  return (
    <ShowcaseCover
      title={item.title}
      href={`/showcases/${item.slug}?id=${item.id}`}
      image={showcaseMediaSrc(item.coverUrl)}
      mediaLabel={countLabel(item.media)}
    />
  );
}

export function ShowcaseCover({
  title,
  href,
  image,
  mediaLabel,
  organizerName,
}: {
  title: string;
  href: string;
  image: string | null;
  mediaLabel?: string;
  organizerName?: string;
}) {
  return (
    <ListingCard
      variant="showcase"
      title={title}
      image={image}
      eyebrow={organizerName}
      metadata={mediaLabel}
      mediaOverlay={
        <>
          {mediaLabel && <span>{mediaLabel}</span>}
          <strong>
            View showcase <span aria-hidden="true">→</span>
          </strong>
        </>
      }
      link={{
        href,
        label: `View showcase: ${title}${organizerName ? ` · ${organizerName}` : ""}`,
      }}
    />
  );
}
