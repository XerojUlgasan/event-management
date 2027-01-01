import { useId, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Icon, NativeDialog } from "@event-management/ui";
import type { CatalogGallery } from "../../lib/services/catalog/use-gallery";
import { lockCatalogScroll } from "./catalog-scroll-lock";
import "../../styles/catalog/package-editor.css";
import "../../styles/catalog/studio-editor.css";

/**
 * Full-screen listing editor: the form card on the left and a live customer
 * preview on the right.
 */
export function CatalogStudioEditor<T>({
  initial,
  entity,
  isNew = false,
  saveLabel = "Save changes",
  onClose,
  onSaved,
  onSave,
  savePending,
  validate,
  renderFields,
  renderPreview,
  gallery,
  uploading = false,
  blockedReason,
  badge,
  onDiscard,
}: {
  initial: T;
  entity: string;
  /** Titles the page "New …" instead of "Edit …". */
  isNew?: boolean;
  saveLabel?: string;
  onClose: () => void;
  onSaved: () => void;
  onSave: (content: T) => Promise<void>;
  /** A nested edit must be confirmed or canceled first. */
  savePending?: (content: T) => boolean;
  /** Return a message for the header, or false for errors shown on the fields. */
  validate?: (content: T) => string | false | undefined;
  renderFields: (content: T, setContent: (next: T) => void) => ReactNode;
  renderPreview?: (content: T) => ReactNode;
  gallery?: CatalogGallery;
  /** A separate media field must finish before editing or closing. */
  uploading?: boolean;
  /** Why saving is off. Fields keep their values but cannot change. */
  blockedReason?: string;
  badge?: ReactNode;
  /** Clears state the caller keeps beside the content. */
  onDiscard?: () => void;
}) {
  const lineId = useId();

  const [content, setContent] = useState<T>(() => structuredClone(initial));

  const initialRef = useRef(initial);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = `${isNew ? "New" : "Edit"} ${entity}`;
  const saveDisabled =
    !!blockedReason || gallery?.uploading || savePending?.(content);

  const dirty =
    JSON.stringify(content) !== JSON.stringify(initialRef.current) ||
    Boolean(gallery?.dirty);

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    const unlockScroll = lockCatalogScroll();
    dialogRef.current?.showModal();
    dialogRef.current
      ?.querySelector<HTMLInputElement>("[data-editor-name]")
      ?.focus();

    return () => {
      dialogRef.current?.close();
      unlockScroll();
      trigger?.focus();
    };
  }, []);

  const cancel = () => {
    gallery?.cancelAndCleanup(!!blockedReason);
    onClose();
  };

  const discard = () => {
    gallery?.cancelAndCleanup(!!blockedReason);
    setContent(structuredClone(initialRef.current));
    setError("");
    onDiscard?.();
  };

  const save = async () => {
    if (busy || uploading || saveDisabled) return;

    const problem = validate?.(content);

    if (problem === false || problem) {
      setError(problem || "");

      return;
    }

    setBusy(true);
    setError("");

    try {
      await onSave(content);
      gallery?.finish();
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

  const status = dirty ? "Unsaved changes" : isNew ? "Not saved yet" : "Saved";

  return (
    <NativeDialog
      ref={dialogRef}
      className="pe-overlay pe-studio-editor ui-catalog-theme"
      aria-label={`${entity[0].toUpperCase()}${entity.slice(1)} editor`}
      onCancel={(event) => {
        event.preventDefault();

        if (!busy && !uploading) cancel();
      }}
    >
      <fieldset disabled={busy || uploading} className="pe-editor-fields">
        <div className="pes-scroll">
          <header className="pes-header">
            <Button
              variant="plain"
              className="pes-back"
              icon="chevronLeft"
              onClick={cancel}
              aria-label={`Back to ${entity}s`}
            />
            <h1>{heading}</h1>
            {badge}
            <p className="pes-status" role="status">
              {!dirty && !isNew && <Icon name="check" size={14} />}
              {status}
            </p>
            <div className="pes-actions">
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
                icon="check"
                pending={busy}
                disabled={saveDisabled}
                aria-describedby={blockedReason ? lineId : undefined}
                onClick={() => void save()}
              >
                {busy ? "Saving…" : saveLabel}
              </Button>
            </div>
            {blockedReason && <p id={lineId}>{blockedReason}</p>}
            {error && (
              <p className="pe-error" role="alert">
                {error}
              </p>
            )}
          </header>
          <div
            className={`pes-layout${renderPreview ? "" : " pes-layout-single"}`}
          >
            <div className="pes-form">
              <fieldset
                disabled={!!blockedReason}
                style={{ display: "contents" }}
              >
                {renderFields(content, setContent)}
              </fieldset>
            </div>
            {renderPreview && (
              <aside className="pes-preview" aria-label="Live preview">
                <h2>
                  <Icon name="eye" size={18} />
                  Live preview
                </h2>
                <div className="pes-preview-card">{renderPreview(content)}</div>
              </aside>
            )}
          </div>
        </div>
      </fieldset>
    </NativeDialog>
  );
}
