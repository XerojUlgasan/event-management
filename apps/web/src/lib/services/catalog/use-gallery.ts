import { mediaSchema } from "@event-management/contracts/catalog-media";
import { useEffect, useRef, useState } from "react";
import {
  catalogMediaSrc,
  deleteCatalogMedia,
  uploadCatalogMedia,
} from "../../data/catalog/media";
import { validateImageFile } from "../../utils/catalog/media-validation";

export const MAX_GALLERY_PHOTOS = 12;

/** A saved cover that is not an uploaded catalog file cannot be written back. */
const EXTERNAL_COVER = "saved-cover";

type GalleryPhoto = { id: string; url: string };

type GallerySource = {
  imageUrl?: string | null;
  gallery?: GalleryPhoto[];
} | null;

function savedGallery(source: GallerySource | undefined) {
  const stored = source?.gallery ?? [];
  const imageUrl = source?.imageUrl;

  if (!imageUrl) return { photos: stored, cover: stored[0]?.id, stored };

  const mediaId =
    imageUrl.match(/\/v1\/catalog-media\/([a-f0-9-]{36})$/i)?.[1] ??
    EXTERNAL_COVER;

  const photos = stored.some(({ id }) => id === mediaId)
    ? stored
    : [{ id: mediaId, url: imageUrl }, ...stored];

  return { photos, cover: mediaId, stored };
}

/** Photos for one listing: uploads, ordering, cover choice and upload cleanup. */
export function useGallery(source?: GallerySource, organizerSlug?: string) {
  const [saved] = useState(() => savedGallery(source));

  const [photos, setPhotos] = useState<GalleryPhoto[]>(saved.photos);
  const [coverId, setCoverId] = useState<string | undefined>(saved.cover);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  // Uploads made in this session. Any that are not saved get deleted.
  const uploads = useRef<string[]>([]);
  const activeUpload = useRef<symbol | null>(null);

  const discardUpload = (id: string) => {
    void deleteCatalogMedia(id, organizerSlug).catch(() => {});
  };

  useEffect(
    () => () => {
      activeUpload.current = null;
    },
    [],
  );

  const add = async (files: File[]) => {
    if (activeUpload.current || !files.length) return;

    const current = Symbol();
    activeUpload.current = current;
    setUploading(true);
    setError("");

    let count = photos.length;

    try {
      for (const file of files) {
        if (count >= MAX_GALLERY_PHOTOS) {
          setError(`Add up to ${MAX_GALLERY_PHOTOS} photos.`);
          break;
        }

        const invalid = validateImageFile(file);

        if (invalid) {
          setError(invalid);
          continue;
        }

        const media = mediaSchema.parse(
          await uploadCatalogMedia(file, organizerSlug),
        );

        if (
          !media.id ||
          !media.url ||
          media.source !== "upload" ||
          media.kind !== "image"
        )
          throw new Error("Invalid photo upload.");

        if (activeUpload.current !== current) {
          discardUpload(media.id);

          return;
        }

        const photo = { id: media.id, url: media.url };

        count += 1;
        uploads.current.push(photo.id);
        setPhotos((list) => [...list, photo]);
        setCoverId((cover) => cover ?? photo.id);
      }
    } catch {
      if (activeUpload.current === current)
        setError("Photo upload failed. Try again.");
    } finally {
      if (activeUpload.current === current) {
        activeUpload.current = null;
        setUploading(false);
      }
    }
  };

  const remove = (id: string) => {
    const next = photos.filter((photo) => photo.id !== id);

    setPhotos(next);
    setError("");

    if (coverId === id) setCoverId(next[0]?.id);
  };

  const reorder = (ids: string[]) =>
    setPhotos((list) =>
      ids.flatMap((id) => list.filter((photo) => photo.id === id)),
    );

  const ids = photos.flatMap(({ id }) => (id === EXTERNAL_COVER ? [] : [id]));

  const galleryChanged =
    ids.join() !== saved.stored.map(({ id }) => id).join();

  const dirty =
    coverId !== saved.cover ||
    photos.map(({ id }) => id).join() !==
      saved.photos.map(({ id }) => id).join();

  /** Call after a successful save. */
  const finish = () => {
    activeUpload.current = null;

    for (const id of uploads.current)
      if (!ids.includes(id)) discardUpload(id);

    uploads.current = [];
  };

  /** Drops every change and deletes this session's uploads. */
  const cancelAndCleanup = () => {
    activeUpload.current = null;

    for (const id of uploads.current) discardUpload(id);

    uploads.current = [];
    setPhotos(saved.photos);
    setCoverId(saved.cover);
    setUploading(false);
    setError("");
  };

  const resolved = photos.map((photo) => ({
    id: photo.id,
    url: catalogMediaSrc(photo.url),
  }));

  return {
    photos: resolved,
    coverId,
    /** Unresolved URLs, for preview items shaped like API responses. */
    preview: {
      gallery: photos,
      imageUrl: photos.find(({ id }) => id === coverId)?.url ?? null,
    },
    /** `undefined` keeps the saved cover; `null` clears it. */
    mediaId:
      coverId === saved.cover || coverId === EXTERNAL_COVER
        ? undefined
        : (coverId ?? null),
    /** `undefined` keeps the saved gallery. */
    galleryMediaIds: galleryChanged ? ids : undefined,
    dirty,
    uploading,
    error,
    add,
    remove,
    reorder,
    setCover: setCoverId,
    finish,
    cancelAndCleanup,
  };
}

export type CatalogGallery = ReturnType<typeof useGallery>;
