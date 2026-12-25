import { useState } from "react";
import type { PackageContent } from "@event-management/contracts/catalog";
import { EVENT_TYPE_LABELS } from "@event-management/contracts/catalog-filters";
import { Badge, Tabs } from "@event-management/ui";
import { CatalogCreateDialog } from "./CatalogCreateDialog";
import {
  PackageAddonsFields,
  PackageExclusionsFields,
  PackageInclusionsFields,
  type PackageReferences,
} from "./PackageContentsFields";
import { PackageDetailsFields } from "./PackageDetailsFields";
import { CatalogPhotosField } from "./CatalogPhotosField";
import { validatePackageDetails } from "../../lib/utils/catalog/details-validation";
import { CatalogStudioEditor } from "./CatalogStudioEditor";
import { CatalogCard } from "./CatalogCard";
import {
  createPackage,
  updatePackage,
  packageImageSrc,
  type AdminPackage,
} from "../../lib/data/catalog/packages";
import { priceLabel } from "../../lib/utils/formatting/money";
import { PackageDetail } from "./CatalogContent";
import { useGallery } from "../../lib/services/catalog/use-gallery";
import { ApiError } from "../../lib/http/request";
import "../../styles/catalog/package-editor.css";

const blank = (): PackageContent => ({
  name: "",
  description: "",
  maxGuests: 100,
  price: { kind: "fixed", currency: "PHP", amountMinor: 0 },
  sections: [],
  eventType: null,
  contents: { inclusions: [], exclusions: [] },
  addons: [],
});

const toContent = (item: AdminPackage): PackageContent => ({
  name: item.name,
  description: item.description,
  maxGuests: item.maxGuests,
  price: item.price,
  // Required by the write schema; passed back exactly as stored.
  sections: item.sections,
  eventType: item.eventType ?? null,
  durationMinutes: item.durationMinutes ?? null,
  defaultDownPaymentMinor: item.defaultDownPaymentMinor ?? null,
  venueId: item.venueId ?? null,
  venueIsOptional: item.venueIsOptional ?? false,
  contents: item.contents ?? { inclusions: [], exclusions: [] },
  addons: item.addons ?? [],
});

/** Resolves picker names so the preview reads like the published package. */
const previewDetails = (
  content: PackageContent,
  references?: PackageReferences,
) => {
  const venue = references?.venues.find(({ id }) => id === content.venueId);

  return {
    inclusions: (content.contents?.inclusions ?? []).map((inclusion) =>
      inclusion.type === "service"
        ? {
            type: "service" as const,
            serviceId: inclusion.service_id,
            name:
              references?.services.find(
                ({ id }) => id === inclusion.service_id,
              )?.name ?? null,
            slug: null,
            imageUrl: null,
            pax: inclusion.pax,
            minutes: inclusion.minutes,
          }
        : inclusion,
    ),
    venue: venue
      ? {
          id: venue.id,
          name: venue.name,
          slug: "",
          location: null,
          imageUrl: null,
          fixedPricePesos: null,
        }
      : null,
  };
};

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
      eventTypeBadge={
        item.eventType ? EVENT_TYPE_LABELS[item.eventType] : null
      }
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
  const [tab, setTab] = useState("overview");

  const gallery = useGallery(initial, organizerSlug);

  const cancel = () => {
    gallery.cancelAndCleanup();
    onClose();
  };

  if (saveCustom && !initial && !prepared) {
    return (
      <CatalogCreateDialog
        entity="package"
        privateProposal
        initial={draft}
        uploading={gallery.uploading}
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
            privateProposal
            showName={false}
            photos={
              <CatalogPhotosField gallery={gallery} name={content.name} />
            }
          />
        )}
      />
    );
  }

  return (
    <CatalogStudioEditor<PackageContent>
      badge={saveCustom && <Badge tone="warning">Private</Badge>}
      initial={initial ? toContent(initial) : draft}
      entity="package"
      isNew={!initial}
      saveLabel={saveCustom ? "Save private package" : "Save changes"}
      onClose={onClose}
      onSaved={onSaved}
      gallery={gallery}
      validate={(content) =>
        validatePackageDetails(content) ??
        (!initial && !saveCustom && !gallery.coverId
          ? "Add at least one photo."
          : undefined)
      }
      onSave={async (values) => {
        const content: PackageContent = {
          ...values,
          ...(gallery.galleryMediaIds
            ? { galleryMediaIds: gallery.galleryMediaIds }
            : {}),
        };
        const thumbnailId = gallery.mediaId;

        if (saveCustom) {
          try {
            await saveCustom(content, thumbnailId);
          } catch (error) {
            if (error instanceof ApiError && error.status === 409)
              gallery.cancelAndCleanup();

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
      renderFields={(content, setContent) => {
        const props = { content, onChange: setContent };
        const tabs = [
          { value: "overview", label: "Overview" },
          {
            value: "inclusions",
            label: "Inclusions",
            count: content.contents?.inclusions.length ?? 0,
          },
          {
            value: "exclusions",
            label: "Exclusions",
            count: content.contents?.exclusions.length ?? 0,
          },
          {
            value: "addons",
            label: "Add-ons",
            count: content.addons?.length ?? 0,
          },
        ];

        return (
          <>
            <Tabs
              role="tablist"
              className="pes-tabs"
              aria-label="Package sections"
              active={tab}
              onChange={setTab}
              items={tabs.map((item) => ({
                ...item,
                id: `package-tab-${item.value}`,
                panelId: "package-panel",
              }))}
            />
            <div
              id="package-panel"
              role="tabpanel"
              aria-labelledby={`package-tab-${tab}`}
            >
              {tab === "overview" ? (
                <PackageDetailsFields
                  {...props}
                  privateProposal={!!saveCustom}
                  photos={
                    <CatalogPhotosField
                      gallery={gallery}
                      name={content.name}
                    />
                  }
                />
              ) : tab === "inclusions" ? (
                <PackageInclusionsFields
                  {...props}
                  references={references}
                />
              ) : tab === "exclusions" ? (
                <PackageExclusionsFields {...props} />
              ) : (
                <PackageAddonsFields {...props} />
              )}
            </div>
          </>
        );
      }}
      renderPreview={(content) => (
        <PackageDetail
          preview
          item={{
            ...content,
            ...gallery.preview,
            details: previewDetails(content, references),
          }}
        />
      )}
    />
  );
}
