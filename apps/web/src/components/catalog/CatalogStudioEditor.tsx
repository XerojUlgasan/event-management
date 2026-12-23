import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Input, NativeDialog } from "@event-management/ui";
import type { CatalogSection } from "@event-management/contracts/catalog";
import { withCoverPhotoSection } from "../../lib/utils/catalog/service-terms";
import type { useThumbnail } from "../../lib/services/catalog/use-thumbnail";
import { lockCatalogScroll } from "./catalog-scroll-lock";
import "../../styles/catalog/package-editor.css";
import "../../styles/catalog/studio-editor.css";

type StudioContent = {
  name: string;
  sections: CatalogSection[];
};

/**
 * Structured replacement for the drag-and-drop `CatalogEditor`: a named form
 * pane on the left and a live customer preview on the right. Canvas sections
 * are preserved untouched so existing page content keeps rendering.
 */
export function CatalogStudioEditor<T extends StudioContent>({
  initial,
  entity,
  title,
  saveLabel = "Save changes",
  onClose,
  onSaved,
  onSave,
  validate,
  renderFields,
  renderPreview,
  nameBadge,
  thumbnail,
  uploadingThumbnail = thumbnail?.uploading ?? false,
  privateProposal = false,
  nameMaxLength,
}: {
  initial: T;
  entity: string;
  /** Dialog heading, e.g. "Service". Defaults to a capitalized entity. */
  title?: string;
  saveLabel?: string;
  onClose: () => void;
  onSaved: () => void;
  onSave: (content: T) => Promise<void>;
  validate?: (content: T) => string | undefined;
  renderFields: (content: T, setContent: (next: T) => void) => ReactNode;
  renderPreview?: (content: T) => ReactNode;
  nameBadge?: (content: T) => ReactNode;
  thumbnail?: ReturnType<typeof useThumbnail>;
  uploadingThumbnail?: boolean;
  privateProposal?: boolean;
  nameMaxLength?: number;
}) {
  const [content, setContentState] = useState<T>(() => structuredClone(initial));
  const initialRef = useRef(initial);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = title ?? entity[0].toUpperCase() + entity.slice(1);

  const dirty =
    JSON.stringify(content) !== JSON.stringify(initialRef.current);

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    const unlockScroll = lockCatalogScroll();
    dialogRef.current?.showModal();
    dialogRef.current
      ?.querySelector<HTMLInputElement>(".pe-name input")
      ?.focus();

    return () => {
      dialogRef.current?.close();
      unlockScroll();
      trigger?.focus();
    };
  }, []);

  const setContent = (next: T) => setContentState(next);

  const cancel = () => {
    thumbnail?.cancelAndCleanup();
    onClose();
  };

  const discard = () => {
    setContentState(structuredClone(initialRef.current));
    setError("");
  };

  const save = async () => {
    const problem = validate?.(content);

    if (problem) {
      setError(problem);
      return;
    }

    setBusy(true);
    setError("");

    try {
      const mediaId = thumbnail?.mediaId ?? null;
      const payload: T = {
        ...content,
        sections: withCoverPhotoSection(content.sections, mediaId),
      };

      await onSave(payload);
      thumbnail?.finish(payload.sections);
      onSaved();
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : "Could not save. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <NativeDialog
      ref={dialogRef}
      className="pe-overlay"
      aria-label={`${heading} editor`}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      <fieldset disabled={busy} className="pe-editor-fields">
        <header className="pe-bar">
          <Button
            variant="plain"
            className="pe-back"
            onClick={cancel}
            aria-label={`Back to ${entity}s`}
          >
            ←
          </Button>
          <label className="pe-name">
            <small>{heading.toUpperCase()} NAME</small>
            <Input
              variant="plain"
              aria-label={`${heading} name`}
              maxLength={nameMaxLength}
              value={content.name}
              placeholder={`Untitled ${entity}`}
              onChange={(event) =>
                setContent({ ...content, name: event.target.value })
              }
            />
            {nameBadge && (
              <span className="pe-name-badge">{nameBadge(content)}</span>
            )}
          </label>
          <div className="pe-bar-actions">
            <Button
              variant="secondary"
              onClick={discard}
              disabled={!dirty || busy}
            >
              Discard
            </Button>
            <Button
              variant="secondary"
              size="icon"
              icon="close"
              aria-label="Cancel"
              title="Cancel"
              onClick={cancel}
              disabled={busy}
            />
            <Button
              icon="save"
              aria-label={busy ? "Saving…" : saveLabel}
              title={busy ? "Saving…" : saveLabel}
              pending={busy}
              disabled={uploadingThumbnail}
              onClick={() => void save()}
            >
              Save
            </Button>
          </div>
        </header>
        {error && (
          <p className="pe-error" role="alert">
            {error}
          </p>
        )}
        <div className={`pe-studio${renderPreview ? "" : " pe-studio-single"}`}>
          <div className="pe-studio-form">{renderFields(content, setContent)}</div>
          {renderPreview && (
            <aside className="pe-studio-preview" aria-label="Preview">
              {renderPreview(content)}
            </aside>
          )}
        </div>
      </fieldset>
    </NativeDialog>
  );
}
