import { useState, type KeyboardEvent } from "react";
import { Button } from "../atoms/Button";
import { CatalogThumbnail } from "../atoms/CatalogThumbnail";
import { Icon } from "../atoms/Icon";

export type CatalogPhoto = { id: string; url: string; alt: string };

export type PhotoGalleryProps = {
  photos: CatalogPhoto[];
  "aria-label"?: string;
  emptyLabel?: string;
  className?: string;
  /** Shows only the first photo, without navigation or thumbnails. */
  coverOnly?: boolean;
};

export function PhotoGallery({
  photos,
  "aria-label": ariaLabel = "Photos",
  emptyLabel = "No photos yet",
  className = "",
  coverOnly = false,
}: PhotoGalleryProps) {
  const [activeId, setActiveId] = useState<string>();

  const index = Math.max(
    0,
    photos.findIndex((photo) => photo.id === activeId),
  );

  const current = photos[index];
  const rootClass = `ui-gallery${className ? ` ${className}` : ""}`;

  if (!current)
    return (
      <div className={rootClass}>
        <div className="ui-gallery-main ui-gallery-empty">
          <Icon name="image" size={32} />
          <p>{emptyLabel}</p>
        </div>
      </div>
    );

  if (coverOnly)
    return (
      <div className={rootClass}>
        <div className="ui-gallery-main">
          <img src={photos[0]!.url} alt={photos[0]!.alt} />
        </div>
      </div>
    );

  const show = (next: number) =>
    setActiveId(photos[(next + photos.length) % photos.length]?.id);

  const onKeyDown = (event: KeyboardEvent) => {
    const targets: Record<string, number> = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: photos.length - 1,
    };
    const next = targets[event.key];

    if (next === undefined) return;

    event.preventDefault();
    show(next);
  };

  return (
    <div
      className={rootClass}
      role="group"
      aria-roledescription="carousel"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
    >
      <div className="ui-gallery-main" tabIndex={0}>
        <img key={current.id} src={current.url} alt={current.alt} />
        <span className="ui-gallery-count" aria-live="polite">
          {index + 1} / {photos.length}
        </span>
        {photos.length > 1 && (
          <span className="ui-gallery-nav">
            <Button
              variant="plain"
              aria-label="Previous photo"
              onClick={() => show(index - 1)}
            >
              <Icon name="chevronLeft" />
            </Button>
            <Button
              variant="plain"
              aria-label="Next photo"
              onClick={() => show(index + 1)}
            >
              <Icon name="chevron" />
            </Button>
          </span>
        )}
      </div>
      {photos.length > 1 && (
        <ul className="ui-gallery-thumbs">
          {photos.map((photo, position) => (
            <li key={photo.id}>
              <Button
                variant="plain"
                aria-label={`Show photo ${position + 1}: ${photo.alt}`}
                aria-current={position === index ? "true" : undefined}
                onClick={() => show(position)}
              >
                <CatalogThumbnail src={photo.url} />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
