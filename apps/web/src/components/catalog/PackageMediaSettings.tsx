import {
  Button,
  FormField,
  Icon,
  Input,
  NativeDialog,
  Select,
  useNotifications,
} from "@event-management/ui";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { MAX_IMAGE_SIZE_BYTES } from "@event-management/contracts/limits/images";
import { MAX_VIDEO_SIZE_BYTES } from "@event-management/contracts/limits/videos";
import type { CatalogWidget } from "@event-management/contracts/catalog";
import { WidgetContent } from "./CatalogContent";

export type CatalogSamplePhoto = { url: string; label: string };

export function PackageMediaSettings({
  widget,
  fileName,
  samplePhotos,
  onChange,
  onSelectFile,
  onClose,
  entity = "package",
}: {
  entity?: "package" | "service" | "listing" | "venue";
  widget: CatalogWidget;
  fileName?: string;
  samplePhotos?: readonly CatalogSamplePhoto[];
  onChange: (patch: Partial<CatalogWidget>) => void;
  onSelectFile: (file?: File) => string | undefined;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { notifyError } = useNotifications();
  const [error, setError] = useState("");
  const isPhoto = widget.type === "photo";
  const title = isPhoto ? "Photo settings" : "Video settings";
  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    const node = dialog.current;
    node?.showModal();

    return () => {
      node?.close();
      trigger?.focus();
    };
  }, []);

  return createPortal(
    <NativeDialog
      ref={dialog}
      className="pe-media-dialog"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <header>
        <h2>{title}</h2>
        <Button
          variant="plain"
          type="button"
          className="pe-media-close"
          aria-label={`Close ${title.toLowerCase()}`}
          onClick={onClose}
        >
          <Icon name="close" size={20} strokeWidth="1.5" />
        </Button>
      </header>
      <div className="pe-media-dialog-body">
        <div className="pe-media-settings-preview">
          <WidgetContent widget={widget} editor />
        </div>
        {samplePhotos ? (
          <FormField label="Sample photo">
            {(props) => (
              <Select
                {...props}
                value={widget.media?.url ?? ""}
                onChange={(event) =>
                  onChange({
                    media: {
                      kind: "image",
                      source: "sample",
                      url: event.target.value,
                    },
                  })
                }
              >
                {samplePhotos.map(({ url, label }) => (
                  <option key={url} value={url}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        ) : (
          <label>
            Upload {isPhoto ? "photo" : "video"}
            <Input
              variant="plain"
              type="file"
              accept={
                isPhoto
                  ? "image/jpeg,image/png,image/webp"
                  : "video/mp4,video/webm"
              }
              onChange={(event) => {
                const error = onSelectFile(event.target.files?.[0]);
                setError(error || "");

                if (error) notifyError(error);
              }}
            />
            <small>
              {isPhoto ? "JPEG, PNG, or WebP" : "MP4 or WebM"} · Maximum{" "}
              {Math.floor(
                (isPhoto ? MAX_IMAGE_SIZE_BYTES : MAX_VIDEO_SIZE_BYTES) /
                  1024 /
                  1024,
              )}{" "}
              MiB
              {fileName && (
                <span className="pe-media-filename">Selected: {fileName}</span>
              )}
            </small>
          </label>
        )}
        {error && (
          <p className="pe-media-error" role="alert">
            {error}
          </p>
        )}
        {isPhoto && (
          <label>
            Image description
            <Input
              maxLength={MAX_CATALOG_TEXT_LENGTH}
              value={widget.alt}
              onChange={(event) => onChange({ alt: event.target.value })}
            />
            <small>Describe the image for people using screen readers.</small>
          </label>
        )}
        <label>
          Caption
          <Input
            maxLength={MAX_CATALOG_TEXT_LENGTH}
            value={widget.caption}
            onChange={(event) => onChange({ caption: event.target.value })}
          />
        </label>
        {!isPhoto && (
          <label className="pe-autoplay-option">
            <Input
              variant="plain"
              type="checkbox"
              checked={widget.autoplay}
              onChange={(event) => onChange({ autoplay: event.target.checked })}
            />
            <span>
              Autoplay for customers
              <small>
                Starts muted. Customers can unmute or pause the video.
              </small>
            </span>
          </label>
        )}
      </div>
      <footer>
        <p>Changes apply when you save the {entity}.</p>
        <Button type="button" onClick={onClose}>
          Done
        </Button>
      </footer>
    </NativeDialog>,
    document.body,
  );
}
