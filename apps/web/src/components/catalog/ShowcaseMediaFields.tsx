import { useRef, type Dispatch, type SetStateAction } from "react";
import { Button, Input, notificationErrorMessage } from "@event-management/ui";
import { MAX_SHOWCASE_GALLERY } from "@event-management/contracts/limits/showcase";
import { MAX_IMAGE_SIZE_BYTES } from "@event-management/contracts/limits/images";
import {
  uploadShowcaseMedia,
  showcaseMediaSrc,
} from "../../lib/data/showcases/showcases";
import { ApiError } from "../../lib/http/request";
import type { ShowcaseMediaItem } from "@event-management/contracts/showcase";

export type ShowcaseDraft = {
  listingLinks?: import("@event-management/contracts/showcase").ShowcaseLink[];
  title: string;
  description: string;
  cover: ShowcaseMediaItem | null;
  gallery: ShowcaseMediaItem[];
};

export type Uploading = "cover" | "gallery" | null;

export type ShowcaseErrors = Partial<
  Record<"title" | "description" | "cover", string>
>;

export function ShowcaseMediaFields({
  organizerSlug,
  draft,
  change,
  errors,
  setErrors,
  uploading,
  setUploading,
  setFailure,
}: {
  organizerSlug?: string;
  draft: ShowcaseDraft;
  change: (next: ShowcaseDraft) => void;
  errors: ShowcaseErrors;
  setErrors: Dispatch<SetStateAction<ShowcaseErrors>>;
  uploading: Uploading;
  setUploading: (value: Uploading) => void;
  setFailure: (message: string) => void;
}) {
  const { cover, gallery } = draft;
  const uploadingCover = uploading === "cover";
  const uploadingGallery = uploading === "gallery";
  const coverInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  async function handleCoverChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];

    if (!file || uploading) return;

    setFailure("");
    const chooseImage = "Choose a JPEG, PNG or WebP image for the cover.";

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setErrors((current) => ({ ...current, cover: chooseImage }));
      e.target.value = "";

      return;
    }

    setUploading("cover");

    try {
      const result = await uploadShowcaseMedia(file, organizerSlug);
      change({ ...draft, cover: result });
      setErrors((current) => ({ ...current, cover: "" }));
    } catch (err) {
      setErrors((current) => ({
        ...current,
        cover:
          err instanceof ApiError && err.status === 400
            ? chooseImage
            : notificationErrorMessage(err, "Cover upload failed. Try again."),
      }));
    } finally {
      setUploading(null);
      e.target.value = "";
    }
  }

  async function handleGalleryChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(
      0,
      MAX_SHOWCASE_GALLERY - gallery.length,
    );

    if (!files.length || uploading) return;

    setFailure("");

    setUploading("gallery");

    try {
      const results = await Promise.allSettled(
        files.map((file) => uploadShowcaseMedia(file, organizerSlug)),
      );

      const uploaded = results.flatMap((r) =>
        r.status === "fulfilled" ? [r.value] : [],
      );

      change({ ...draft, gallery: [...gallery, ...uploaded] });

      const failed = results.find((r) => r.status === "rejected");

      if (failed)
        setFailure(
          notificationErrorMessage(
            failed.reason,
            "One or more uploads failed.",
          ),
        );
    } catch (err) {
      setFailure(notificationErrorMessage(err, "One or more uploads failed."));
    } finally {
      setUploading(null);
      e.target.value = "";
    }
  }

  function moveGalleryItem(from: number, to: number) {
    const next = [...gallery];
    [next[from], next[to]] = [next[to]!, next[from]!];
    change({ ...draft, gallery: next });
  }

  return (
    <>
      <Input
        ref={coverInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        style={{ display: "none" }}
        onChange={handleCoverChange}
      />
      <Input
        ref={galleryInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
        multiple
        style={{ display: "none" }}
        onChange={handleGalleryChange}
      />

      <div className="pe-field">
        <span className="showcase-media-label">
          Cover image <span aria-hidden="true">*</span>
        </span>
        {cover ? (
          <div className="showcase-editor-cover-preview">
            <img
              src={showcaseMediaSrc(cover.url)}
              alt="Cover preview"
              width={140}
              height={94}
            />
            <Button
              variant="secondary"
              aria-label="Remove cover image"
              onClick={() => change({ ...draft, cover: null })}
            >
              Remove
            </Button>
          </div>
        ) : (
          <Button
            variant="secondary"
            className="showcase-editor-upload-btn"
            aria-invalid={!!errors.cover}
            aria-describedby={errors.cover ? "sc-cover-error" : undefined}
            disabled={uploadingCover}
            onClick={() => coverInputRef.current?.click()}
          >
            {uploadingCover ? "Uploading…" : "Choose cover image"}
          </Button>
        )}
        {!cover && !errors.cover && (
          <span className="pe-field-hint">
            JPEG, PNG or WebP up to {MAX_IMAGE_SIZE_BYTES / 1024 / 1024} MiB.
          </span>
        )}
        {errors.cover && (
          <span id="sc-cover-error" className="pe-field-error" role="alert">
            {errors.cover}
          </span>
        )}
      </div>

      <div className="pe-field">
        <span className="showcase-media-label">
          Gallery{" "}
          <span className="pe-field-hint-inline">
            ({gallery.length}/{MAX_SHOWCASE_GALLERY})
          </span>
        </span>
        <div className="showcase-editor-gallery">
          {gallery.map((item, idx) => (
            <div
              key={item.id}
              className="showcase-editor-gallery-item"
              role="group"
              aria-label={`Gallery ${item.kind} ${idx + 1} of ${gallery.length}`}
            >
              {item.kind === "image" ? (
                <img
                  src={showcaseMediaSrc(item.url)}
                  alt=""
                  width={144}
                  height={108}
                />
              ) : (
                <video
                  src={showcaseMediaSrc(item.url)}
                  muted
                  playsInline
                  preload="metadata"
                  aria-hidden="true"
                />
              )}
              <div className="showcase-editor-gallery-actions">
                <Button
                  variant="plain"
                  className="icon-button"
                  aria-label="Move up"
                  disabled={idx === 0}
                  onClick={() => moveGalleryItem(idx, idx - 1)}
                >
                  ↑
                </Button>
                <Button
                  variant="plain"
                  className="icon-button"
                  aria-label="Move down"
                  disabled={idx === gallery.length - 1}
                  onClick={() => moveGalleryItem(idx, idx + 1)}
                >
                  ↓
                </Button>
                <Button
                  variant="plain"
                  className="icon-button icon-button-danger"
                  aria-label="Remove"
                  onClick={() =>
                    change({
                      ...draft,
                      gallery: gallery.filter((m) => m.id !== item.id),
                    })
                  }
                >
                  ✕
                </Button>
              </div>
            </div>
          ))}
          {gallery.length < MAX_SHOWCASE_GALLERY && (
            <Button
              variant="plain"
              type="button"
              className="showcase-editor-gallery-add"
              aria-label="Add gallery photos or videos"
              disabled={uploadingGallery}
              onClick={() => galleryInputRef.current?.click()}
            >
              {uploadingGallery ? "Uploading…" : "+ Add"}
            </Button>
          )}
        </div>
        <span className="pe-field-hint">
          Images and videos. Up to {MAX_SHOWCASE_GALLERY} items. Reorder with ↑
          ↓.
        </span>
      </div>
    </>
  );
}
