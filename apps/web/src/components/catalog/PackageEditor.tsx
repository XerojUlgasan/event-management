import { useState } from "react";
import type { PackageContent } from "@event-management/contracts/catalog";
import { CatalogCreateDialog } from "./CatalogCreateDialog";
import {
  PackageContentsFields,
  type PackageReferences,
} from "./PackageContentsFields";
import { PackageDetailsFields } from "./PackageDetailsFields";
import { validatePackageDetails } from "../../lib/utils/catalog/details-validation";
import { newCatalogSection } from "./catalog-section-utils";
import { CatalogStudioEditor } from "./CatalogStudioEditor";
import { CatalogCard } from "./CatalogCard";
import {
  createPackage,
  updatePackage,
  packageImageSrc,
  type AdminPackage,
} from "../../lib/data/catalog/packages";
import { priceLabel } from "../../lib/utils/formatting/money";
import { PackageCanvas } from "./CatalogContent";
import { useThumbnail } from "../../lib/services/catalog/use-thumbnail";
import { ApiError } from "../../lib/http/request";
import "../../styles/catalog/package-editor.css";

const blank = (): PackageContent => ({
  name: "",
  description: "",
  maxGuests: 100,
  price: { kind: "fixed", currency: "PHP", amountMinor: 0 },
  sections: [newCatalogSection()],
  eventType: null,
  contents: { inclusions: [], exclusions: [] },
});

const toContent = (item: AdminPackage): PackageContent => ({
  name: item.name,
  description: item.description,
  maxGuests: item.maxGuests,
  price: item.price,
  sections: item.sections,
  eventType: item.eventType ?? null,
  durationMinutes: item.durationMinutes ?? null,
  defaultDownPaymentMinor: item.defaultDownPaymentMinor ?? null,
  venueId: item.venueId ?? null,
  venueIsOptional: item.venueIsOptional ?? false,
  contents: item.contents ?? { inclusions: [], exclusions: [] },
});

export function PackageCard({
  item,
  action,
}: {
  item: PackageContent & { imageUrl?: string | null };
  action?: React.ReactNode;
}) {
  return (
    <CatalogCard
      image={packageImageSrc(item.imageUrl ?? null) || undefined}
      eyebrow="Event package"
      title={item.name || "Untitled package"}
      description={item.description}
      metadata={[
        {
          label: "Package price",
          value: priceLabel(item.price).replace(/ total$/, ""),
        },
        { label: "Maximum guests", value: `Up to ${item.maxGuests} guests` },
      ]}
      eventTypeBadge={item.eventType ?? null}
      action={action}
    />
  );
}

export function PackageEditor({
  initial,
  onClose,
  onSaved,
  onSave,
  saveCustom,
  organizerSlug,
  references,
}: {
  initial: AdminPackage | null;
  organizerSlug?: string;
  catalogScope?: "organizer";
  onClose: () => void;
  onSaved: () => void;
  onSave?: (
    content: PackageContent,
    thumbnailMediaId: string | null | undefined,
  ) => Promise<void>;
  saveCustom?: (
    content: PackageContent,
    thumbnailMediaId?: string | null,
  ) => Promise<void>;
  /** Same-organizer services/venues for inclusion and venue pickers. */
  references?: PackageReferences;
}) {
  const [draft, setDraft] = useState(blank);
  const [prepared, setPrepared] = useState(false);

  const thumbnail = useThumbnail(initial?.imageUrl, organizerSlug);

  const cancel = () => {
    thumbnail.cancelAndCleanup();
    onClose();
  };

  if (saveCustom && !initial && !prepared) {
    return (
      <CatalogCreateDialog
        entity="package"
        privateProposal={!!saveCustom}
        initial={draft}
        uploading={thumbnail.uploading}
        onClose={cancel}
        onContinue={(content) => {
          setDraft(content);
          setPrepared(true);
        }}
        validate={validatePackageDetails}
        renderDetails={(content, setContent) => (
          <PackageDetailsFields
            content={content}
            onChange={setContent}
            privateProposal={!!saveCustom}
            thumbnail={thumbnail}
          />
        )}
      />
    );
  }

  const studioInitial = initial ? toContent(initial) : draft;

  return (
    <CatalogStudioEditor<PackageContent>
      nameBadge={(c) =>
        saveCustom ? (
          <span className="pe-private-badge">Private</span>
        ) : c.eventType ? (
          <span>{c.eventType}</span>
        ) : null
      }
      initial={studioInitial}
      entity="package"
      title={saveCustom ? "Private package" : "Package"}
      privateProposal={!!saveCustom}
      saveLabel={saveCustom ? "Save private package" : "Save package"}
      onClose={saveCustom ? cancel : onClose}
      onSaved={onSaved}
      thumbnail={saveCustom ? undefined : thumbnail}
      uploadingThumbnail={thumbnail.uploading}
      validate={validatePackageDetails}
      onSave={async (content) => {
        const thumbnailId = thumbnail.mediaId;

        if (saveCustom) {
          try {
            await saveCustom(content, thumbnailId);
            thumbnail.finish(content.sections);
          } catch (error) {
            if (error instanceof ApiError && error.status === 409)
              thumbnail.cancelAndCleanup();

            throw error;
          }
        } else if (onSave) {
          await onSave(content, thumbnailId);
        } else if (initial)
          await updatePackage(
            initial.id,
            content,
            initial.updatedAt,
            thumbnailId,
            organizerSlug,
          );
        else await createPackage(content, thumbnailId, organizerSlug);
      }}
      renderFields={(content, setContent) => (
        <>
          <PackageDetailsFields
            content={content}
            onChange={setContent}
            privateProposal={!!saveCustom}
            thumbnail={saveCustom ? thumbnail : undefined}
          />
          <PackageContentsFields
            content={content}
            onChange={setContent}
            references={references}
          />
        </>
      )}
      renderPreview={(content) => (
        <PackageCanvas
          item={content}
          bookingAction={
            !saveCustom ? (
              <span className="catalog-detail-action-note">
                Booking opens after the package is saved.
              </span>
            ) : undefined
          }
        />
      )}
    />
  );
}
