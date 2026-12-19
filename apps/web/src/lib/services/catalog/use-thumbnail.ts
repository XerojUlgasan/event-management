import type {
  CatalogMedia,
  CatalogSection,
} from "@event-management/contracts/catalog";
import { mediaSchema } from "@event-management/contracts/catalog-canvas";
import { unreferencedUploadIds } from "./save-catalog-media";
import { useEffect, useRef, useState } from "react";
import {
  catalogMediaSrc,
  deleteCatalogMedia,
  uploadCatalogMedia,
} from "../../data/catalog/media";
import { validateImageFile } from "../../utils/catalog/media-validation";

export function useThumbnail(
  initialImageUrl: string | null = null,
  organizerSlug?: string,
) {
  // A replaced thumbnail may still be a canvas photo or part of undo history.
  const uploads = useRef<string[]>([]);

  const discardUpload = (id: string) => {
    void deleteCatalogMedia(id, organizerSlug).catch(() => {});
  };

  // Undefined preserves the saved image. Null explicitly resets it to the default.
  const [selection, setSelection] = useState<CatalogMedia | null>();
  const activeUpload = useRef<symbol | null>(null);
  const url = selection === undefined ? initialImageUrl : selection?.url;
  const previewUrl = url ? catalogMediaSrc(url) : null;
  const mediaId = selection === null ? null : selection?.id;
  const savedId = initialImageUrl?.match(
    /^\/v1\/catalog-media\/([a-f0-9-]{36})$/i,
  )?.[1];
  const photo: CatalogMedia | undefined =
    selection ??
    (selection === undefined && savedId && initialImageUrl
      ? { id: savedId, source: "upload", kind: "image", url: initialImageUrl }
      : undefined);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  useEffect(
    () => () => {
      activeUpload.current = null;
    },
    [],
  );

  const upload = async (file: File) => {
    if (activeUpload.current) return;

    const validation = validateImageFile(file);
    setError(validation ?? "");

    if (validation) return;

    const current = Symbol();
    activeUpload.current = current;
    setUploading(true);

    try {
      const media = mediaSchema.parse(
        await uploadCatalogMedia(file, organizerSlug),
      );

      if (
        !media.id ||
        !media.url ||
        media.source !== "upload" ||
        media.kind !== "image"
      )
        throw new Error("Invalid thumbnail upload.");

      if (activeUpload.current === current) {
        uploads.current.push(media.id);
        setSelection(media);
      } else discardUpload(media.id);
    } catch {
      if (activeUpload.current === current)
        setError("Thumbnail upload failed. Try again.");
    } finally {
      if (activeUpload.current === current) {
        activeUpload.current = null;
        setUploading(false);
      }
    }
  };

  const unavailable = () => {
    if (!mediaId) return;

    setError("Thumbnail could not be displayed. Choose another image.");
    setSelection(undefined);
  };

  const useDefault = () => {
    setError("");
    setSelection(null);
  };

  const finish = (savedSections?: CatalogSection[]) => {
    activeUpload.current = null;
    const unused = unreferencedUploadIds(savedSections ?? [], uploads.current);

    for (const id of unused)
      if (!savedSections || id !== mediaId) discardUpload(id);

    uploads.current = [];
  };

  const cancelAndCleanup = () => {
    finish();
    setSelection(undefined);
    setUploading(false);
    setError("");
  };

  return {
    mediaId,
    photo,
    previewUrl,
    uploading,
    error,
    upload,
    useDefault,
    keepCurrent: () => setError(""),
    unavailable,
    finish,
    cancelAndCleanup,
  };
}
