import { useState } from "react";
import { Button } from "../atoms/Button";
import { CatalogThumbnail } from "../atoms/CatalogThumbnail";
import { Icon } from "../atoms/Icon";
import type { CatalogPhoto } from "./PhotoGallery";

export type PhotoStripFieldProps = {
  photos: CatalogPhoto[];
  /** Defaults to the first photo. */
  coverId?: string;
  onAdd: () => void;
  onSetCover: (id: string) => void;
  onRemove: (id: string) => void;
  /** Enables the move buttons; receives every photo id in the new order. */
  onReorder?: (ids: string[]) => void;
  uploading?: boolean;
  disabled?: boolean;
  /** Hides the add tile once this many photos exist. */
  maxPhotos?: number;
  helperText?: string;
  "aria-label"?: string;
  className?: string;
};

export function PhotoStripField({
  photos,
  coverId,
  onAdd,
  onSetCover,
  onRemove,
  onReorder,
  uploading = false,
  disabled = false,
  maxPhotos,
  helperText = "Select a photo to change the cover or remove it.",
  "aria-label": ariaLabel = "Photos",
  className = "",
}: PhotoStripFieldProps) {
  const [selectedId, setSelectedId] = useState<string>();

  const index = photos.findIndex((photo) => photo.id === selectedId);

  const selected = photos[index];

  const cover = photos.some((photo) => photo.id === coverId)
    ? coverId
    : photos[0]?.id;

  const move = (offset: -1 | 1) => {
    const ids = photos.map((photo) => photo.id);

    const [id] = ids.splice(index, 1);

    if (id === undefined) return;

    ids.splice(index + offset, 0, id);
    onReorder?.(ids);
  };

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`ui-photo-strip${className ? ` ${className}` : ""}`}
    >
      <ul>
        {photos.map((photo, position) => (
          <li key={photo.id}>
            <Button
              variant="plain"
              className="ui-photo-strip-tile"
              aria-label={`Photo ${position + 1}: ${photo.alt}${photo.id === cover ? " (cover)" : ""}`}
              aria-pressed={photo.id === selectedId}
              disabled={disabled}
              onClick={() =>
                setSelectedId(photo.id === selectedId ? undefined : photo.id)
              }
            >
              <CatalogThumbnail src={photo.url} />
              {photo.id === cover && (
                <span className="ui-photo-strip-cover">Cover</span>
              )}
            </Button>
          </li>
        ))}
        {(maxPhotos === undefined || photos.length < maxPhotos) && (
          <li>
            <Button
              variant="plain"
              className="ui-photo-strip-add"
              pending={uploading}
              disabled={disabled}
              onClick={onAdd}
            >
              {!uploading && <Icon name="plus" />}
              {uploading ? "Uploading…" : "Add photo"}
            </Button>
          </li>
        )}
      </ul>
      {selected && !disabled && (
        <div className="ui-photo-strip-actions">
          <Button
            variant="secondary"
            size="small"
            disabled={selected.id === cover}
            onClick={() => onSetCover(selected.id)}
          >
            Set as cover
          </Button>
          {onReorder && (
            <>
              <Button
                variant="secondary"
                size="small"
                icon="chevronLeft"
                disabled={index === 0}
                onClick={() => move(-1)}
              >
                Move left
              </Button>
              <Button
                variant="secondary"
                size="small"
                icon="chevron"
                disabled={index === photos.length - 1}
                onClick={() => move(1)}
              >
                Move right
              </Button>
            </>
          )}
          <Button
            variant="secondary"
            size="small"
            icon="trash"
            onClick={() => {
              setSelectedId(undefined);
              onRemove(selected.id);
            }}
          >
            Remove
          </Button>
        </div>
      )}
      {helperText && <p className="ui-photo-strip-help">{helperText}</p>}
    </div>
  );
}
