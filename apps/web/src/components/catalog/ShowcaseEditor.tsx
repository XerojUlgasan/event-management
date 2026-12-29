import { useEffect, useId, useRef, useState } from "react";
import {
  Button,
  Input,
  Icon,
  Textarea,
  NativeDialog,
  useNotifications,
  notificationErrorMessage,
} from "@event-management/ui";
import {
  MAX_SHOWCASE_DESCRIPTION_LENGTH,
  MAX_SHOWCASE_GALLERY,
  MAX_SHOWCASE_TITLE_LENGTH,
} from "@event-management/contracts/limits/showcase";
import type {
  ShowcaseMediaItem,
  ShowcaseRecord,
} from "@event-management/contracts/showcase";
import {
  uploadShowcaseMedia,
  createShowcase,
  updateShowcase,
  showcaseMediaSrc,
} from "../../lib/data/showcases/showcases";
import { MAX_IMAGE_SIZE_BYTES } from "@event-management/contracts/limits/images";
import { ApiError } from "../../lib/http/request";
import { lockCatalogScroll } from "./catalog-scroll-lock";
import "../../styles/showcases/editor.css";

export function ShowcaseEditor({
  initial,
  organizerSlug,
  blockedReason,
  onClose,
  onSaved,
}: {
  initial: ShowcaseRecord | null;
  organizerSlug?: string;
  blockedReason?: string;
  onClose: () => void;
  onSaved: (record: ShowcaseRecord) => void;
}) {
  const { notify } = useNotifications();
  const errorId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [cover, setCover] = useState<ShowcaseMediaItem | null>(
    initial
      ? {
          id: initial.coverMediaId,
          kind: "image",
          mimeType: initial.coverMimeType,
          url: initial.coverUrl,
        }
      : null,
  );
  const [gallery, setGallery] = useState<ShowcaseMediaItem[]>(
    initial?.media ?? [],
  );

  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingGallery, setUploadingGallery] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = saving || uploadingCover || uploadingGallery;
  const [failure, setFailure] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    const unlockScroll = lockCatalogScroll();
    dialog?.showModal();
    dialog?.querySelector<HTMLInputElement>("#sc-title")?.focus();

    return () => {
      dialog?.close();
      unlockScroll();

      if (trigger instanceof HTMLElement) trigger.focus();
    };
  }, []);

  function clearError(field: string) {
    setErrors((current) => ({ ...current, [field]: "" }));
  }

  function validate(): boolean {
    const e: Record<string, string> = {};

    if (!title.trim()) e.title = "Title is required.";
    else if (title.trim().length > MAX_SHOWCASE_TITLE_LENGTH)
      e.title = `Title must be ${MAX_SHOWCASE_TITLE_LENGTH} characters or fewer.`;

    if (!description.trim()) e.description = "Description is required.";
    else if (description.trim().length > MAX_SHOWCASE_DESCRIPTION_LENGTH)
      e.description = `Description must be ${MAX_SHOWCASE_DESCRIPTION_LENGTH} characters or fewer.`;

    if (!cover) e.cover = "A cover image is required.";

    setErrors(e);

    if (Object.keys(e).length)
      dialogRef.current
        ?.querySelector<HTMLElement>(
          e.title
            ? "#sc-title"
            : e.description
              ? "#sc-desc"
              : ".showcase-editor-upload-btn",
        )
        ?.focus();

    return Object.keys(e).length === 0;
  }

  async function handleCoverChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];

    if (!file || blockedReason || busy) return;

    setFailure("");
    const chooseImage = "Choose a JPEG, PNG or WebP image for the cover.";

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setErrors((current) => ({ ...current, cover: chooseImage }));
      e.target.value = "";

      return;
    }

    setUploadingCover(true);

    try {
      const result = await uploadShowcaseMedia(file, organizerSlug);
      setCover(result);
      clearError("cover");
    } catch (err) {
      setErrors((current) => ({
        ...current,
        cover:
          err instanceof ApiError && err.status === 400
            ? chooseImage
            : notificationErrorMessage(err, "Cover upload failed. Try again."),
      }));
    } finally {
      setUploadingCover(false);
      e.target.value = "";
    }
  }

  async function handleGalleryChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(
      0,
      MAX_SHOWCASE_GALLERY - gallery.length,
    );

    if (!files.length || blockedReason || busy) return;

    setFailure("");

    setUploadingGallery(true);

    try {
      const results = await Promise.allSettled(
        files.map((file) => uploadShowcaseMedia(file, organizerSlug)),
      );

      const uploaded = results.flatMap((r) =>
        r.status === "fulfilled" ? [r.value] : [],
      );

      setGallery((prev) => [...prev, ...uploaded]);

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
      setUploadingGallery(false);
      e.target.value = "";
    }
  }

  function removeGalleryItem(id: string) {
    setGallery((prev) => prev.filter((m) => m.id !== id));
  }

  function moveGalleryItem(id: string, direction: "up" | "down") {
    setGallery((prev) => {
      const idx = prev.findIndex((m) => m.id === id);

      if (idx === -1) return prev;

      const next = [...prev];
      const swap = direction === "up" ? idx - 1 : idx + 1;

      if (swap < 0 || swap >= next.length) return prev;

      [next[idx], next[swap]] = [next[swap], next[idx]];

      return next;
    });
  }

  async function handleSave() {
    if (busy || blockedReason || !validate()) return;

    setFailure("");

    setSaving(true);

    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        coverMediaId: cover!.id,
        mediaIds: gallery.map((m) => m.id),
      };

      let saved: ShowcaseRecord;

      if (initial) {
        saved = await updateShowcase(
          initial.id,
          {
            ...payload,
            expectedUpdatedAt: initial.updatedAt,
          },
          organizerSlug,
        );
      } else {
        saved = await createShowcase(payload, organizerSlug);
      }

      notify(initial ? "Showcase updated." : "Showcase created as draft.");
      onSaved(saved);
    } catch (err) {
      setFailure(notificationErrorMessage(err, "Save failed. Try again."));
    } finally {
      setSaving(false);
    }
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

      <NativeDialog
        ref={dialogRef}
        className="showcase-editor-dialog"
        onClose={onClose}
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        aria-label={initial ? "Edit showcase" : "Create showcase"}
      >
        <div className="showcase-editor-inner">
          <div className="showcase-editor-header">
            <h2>{initial ? "Edit showcase" : "Create showcase"}</h2>
            <Button
              variant="plain"
              size="icon"
              aria-label="Close"
              disabled={busy}
              onClick={() => dialogRef.current?.close()}
            >
              <Icon name="close" />
            </Button>
          </div>

          <div className="showcase-editor-body">
            <fieldset
              disabled={busy || !!blockedReason}
              className="showcase-editor-fields"
            >
              <div className="pe-field">
                <label htmlFor="sc-title">
                  Title <span aria-hidden="true">*</span>
                </label>
                <Input
                  id="sc-title"
                  type="text"
                  value={title}
                  maxLength={MAX_SHOWCASE_TITLE_LENGTH}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    clearError("title");
                  }}
                  required
                  aria-invalid={!!errors.title}
                />
                {errors.title ? (
                  <span className="pe-field-error" role="alert">
                    {errors.title}
                  </span>
                ) : (
                  <span className="pe-field-hint">
                    Up to {MAX_SHOWCASE_TITLE_LENGTH} characters.
                  </span>
                )}
              </div>

              <div className="pe-field">
                <label htmlFor="sc-desc">
                  Description <span aria-hidden="true">*</span>
                </label>
                <Textarea
                  id="sc-desc"
                  className="showcase-editor-textarea"
                  value={description}
                  maxLength={MAX_SHOWCASE_DESCRIPTION_LENGTH}
                  rows={3}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    clearError("description");
                  }}
                  required
                  aria-invalid={!!errors.description}
                />
                {errors.description ? (
                  <span className="pe-field-error" role="alert">
                    {errors.description}
                  </span>
                ) : (
                  <span className="pe-field-hint">
                    Up to {MAX_SHOWCASE_DESCRIPTION_LENGTH} characters.
                  </span>
                )}
              </div>

              <div className="pe-field">
                <label>
                  Cover image <span aria-hidden="true">*</span>
                </label>
                {cover ? (
                  <div className="showcase-editor-cover-preview">
                    <img
                      src={showcaseMediaSrc(cover.url)}
                      alt="Cover preview"
                    />
                    <Button variant="secondary" onClick={() => setCover(null)}>
                      Remove
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="secondary"
                    className="showcase-editor-upload-btn"
                    disabled={uploadingCover}
                    onClick={() => coverInputRef.current?.click()}
                  >
                    {uploadingCover ? "Uploading…" : "Choose cover image"}
                  </Button>
                )}
                {!cover && !errors.cover && (
                  <span className="pe-field-hint">
                    JPEG, PNG or WebP up to {MAX_IMAGE_SIZE_BYTES / 1024 / 1024}{" "}
                    MiB.
                  </span>
                )}
                {errors.cover && (
                  <span className="pe-field-error" role="alert">
                    {errors.cover}
                  </span>
                )}
              </div>

              <div className="pe-field">
                <label>
                  Gallery{" "}
                  <span className="pe-field-hint-inline">
                    ({gallery.length}/{MAX_SHOWCASE_GALLERY})
                  </span>
                </label>
                <div className="showcase-editor-gallery">
                  {gallery.map((item, idx) => (
                    <div key={item.id} className="showcase-editor-gallery-item">
                      {item.kind === "image" ? (
                        <img src={showcaseMediaSrc(item.url)} alt="" />
                      ) : (
                        <video src={showcaseMediaSrc(item.url)} muted />
                      )}
                      <div className="showcase-editor-gallery-actions">
                        <Button
                          variant="plain"
                          className="icon-button"
                          aria-label="Move up"
                          disabled={idx === 0}
                          onClick={() => moveGalleryItem(item.id, "up")}
                        >
                          ↑
                        </Button>
                        <Button
                          variant="plain"
                          className="icon-button"
                          aria-label="Move down"
                          disabled={idx === gallery.length - 1}
                          onClick={() => moveGalleryItem(item.id, "down")}
                        >
                          ↓
                        </Button>
                        <Button
                          variant="plain"
                          className="icon-button icon-button-danger"
                          aria-label="Remove"
                          onClick={() => removeGalleryItem(item.id)}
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
                  Images and videos. Up to {MAX_SHOWCASE_GALLERY} items. Reorder
                  with ↑ ↓.
                </span>
              </div>
            </fieldset>
          </div>
          {(blockedReason || failure) && (
            <p id={errorId} className="showcase-editor-error" role="alert">
              {blockedReason || failure}
            </p>
          )}
          <div className="showcase-editor-footer">
            <Button
              variant="secondary"
              onClick={() => dialogRef.current?.close()}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void handleSave()}
              pending={saving}
              disabled={busy || !!blockedReason}
              aria-describedby={blockedReason || failure ? errorId : undefined}
            >
              {saving ? "Saving…" : initial ? "Save changes" : "Save draft"}
            </Button>
          </div>
        </div>
      </NativeDialog>
    </>
  );
}
