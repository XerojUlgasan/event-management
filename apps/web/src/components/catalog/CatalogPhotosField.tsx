import { useRef } from "react";
import { Input, PhotoStripField } from "@event-management/ui";
import {
  MAX_GALLERY_PHOTOS,
  type CatalogGallery,
} from "../../lib/services/catalog/use-gallery";

/** Listing photo strip backed by gallery uploads. */
export function CatalogPhotosField({
  gallery,
  name,
}: {
  gallery: CatalogGallery;
  /** Listing name used in photo descriptions. */
  name: string;
}) {
  const fileInput = useRef<HTMLInputElement>(null);

  return (
    <>
      <PhotoStripField
        photos={gallery.photos.map((photo, index) => ({
          ...photo,
          alt: `${name.trim() || "Listing"} photo ${index + 1}`,
        }))}
        coverId={gallery.coverId}
        maxPhotos={MAX_GALLERY_PHOTOS}
        uploading={gallery.uploading}
        onAdd={() => fileInput.current?.click()}
        onSetCover={gallery.setCover}
        onRemove={gallery.remove}
        onReorder={gallery.reorder}
      />
      <Input
        ref={fileInput}
        variant="plain"
        type="file"
        hidden
        multiple
        accept="image/jpeg,image/png,image/webp"
        aria-label="Choose photos"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void gallery.add(files);
        }}
      />
      {gallery.error && (
        <p className="ui-field-error" role="alert">
          {gallery.error}
        </p>
      )}
    </>
  );
}
