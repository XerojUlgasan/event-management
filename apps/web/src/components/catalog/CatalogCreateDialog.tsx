import { useRef, useState, type ReactNode } from "react";
import { Button, Dialog, FormField, Input } from "@event-management/ui";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";

import { ThumbnailField, type ThumbnailFieldProps } from "./ThumbnailField";

export function CatalogCreateDialog<
  T extends { name: string; description?: string },
>({
  entity,
  initial,
  onClose,
  onContinue,
  validate,
  renderDetails,
  privateProposal = false,
  thumbnail,
  metadata,
  uploading = thumbnail?.uploading ?? false,
  nameMaxLength = MAX_CATALOG_TEXT_LENGTH,
}: {
  entity: "package" | "service" | "listing" | "venue";
  privateProposal?: boolean;
  initial: T;
  onClose: () => void;
  onContinue: (content: T) => void;
  validate: (content: T) => string | undefined;
  renderDetails: (
    content: T,
    setContent: React.Dispatch<React.SetStateAction<T>>,
  ) => ReactNode;
  /** When true the Continue button is disabled (e.g. a thumbnail upload is in progress). */
  uploading?: boolean;
  thumbnail?: ThumbnailFieldProps;
  metadata?: (
    content: T,
  ) => NonNullable<ThumbnailFieldProps["card"]>["metadata"];
  nameMaxLength?: number;
}) {
  const [content, setContent] = useState(initial);
  const [attempted, setAttempted] = useState(false);
  const error =
    validate(content) ||
    (thumbnail && !thumbnail.previewUrl && !uploading && !thumbnail.error
      ? "Add a card thumbnail to continue."
      : undefined);
  const nameInput = useRef<HTMLInputElement>(null);

  return (
    <Dialog
      title={privateProposal ? "Create private package" : `Create ${entity}`}
      className={thumbnail ? "catalog-setup" : undefined}
      initialFocus={nameInput}
      intro={
        privateProposal
          ? "Fill in the details first. Fields marked * are required. Next, add content in the editor. Saving creates a private package for this request."
          : entity === "listing"
            ? "Fill in the details, then arrange the listing’s content in the editor. The demo stores your edits in this browser."
            : undefined
      }
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();

          setAttempted(true);

          if (!error && !uploading && !thumbnail?.error) onContinue(content);
        }}
      >
        <div className="catalog-setup-layout">
          <div>
            <div className="form-grid">
              <FormField
                className="full"
                label={`${entity[0].toUpperCase()}${entity.slice(1)} name *`}
              >
                {(field) => (
                  <Input
                    {...field}
                    ref={nameInput}
                    required
                    maxLength={nameMaxLength}
                    value={content.name}
                    onChange={(event) =>
                      setContent({ ...content, name: event.target.value })
                    }
                  />
                )}
              </FormField>
            </div>
            {renderDetails(content, setContent)}
          </div>
          {thumbnail && (
            <ThumbnailField
              {...thumbnail}
              required
              card={{
                title: content.name.trim() || "Untitled " + entity,
                description: content.description ?? "",
                metadata: metadata?.(content) ?? [],
              }}
            />
          )}
        </div>
        {attempted && error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={uploading || Boolean(thumbnail?.error)}
          >
            {uploading ? "Uploading…" : "Continue to editor"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
