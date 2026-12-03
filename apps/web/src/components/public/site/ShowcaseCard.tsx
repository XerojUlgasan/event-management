import type { ShowcaseRecord } from "@event-management/contracts/showcase";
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
      href={`/showcases/${item.slug}`}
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
  const overlay = (
    <span className="showcase-card-overlay">
      {mediaLabel && (
        <span className="showcase-card-overlay-count">{mediaLabel}</span>
      )}
      <span className="showcase-card-overlay-action">
        View showcase <span aria-hidden="true">→</span>
      </span>
    </span>
  );

  return (
    <a
      className="showcase-card"
      href={href}
      aria-label={`View showcase: ${title}${organizerName ? ` · ${organizerName}` : ""}`}
    >
      <span className="showcase-card-media">
        {image && (
          <img
            className="showcase-card-cover-img"
            src={image}
            alt=""
            loading="lazy"
          />
        )}
        {overlay}
      </span>
      <span className="showcase-card-title">
        {organizerName && (
          <small className="catalog-card-kicker">{organizerName}</small>
        )}
        {title}
      </span>
    </a>
  );
}
