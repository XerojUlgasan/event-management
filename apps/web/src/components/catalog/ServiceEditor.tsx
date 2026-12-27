import { useState, type ReactNode } from "react";
import type {
  AdminService,
  ServiceContent,
} from "../../lib/data/catalog/services";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { EVENT_TYPE_LABELS } from "@event-management/contracts/catalog-filters";
import {
  serviceTerms,
  serviceTermsExcessLabel,
  serviceTermsPriceLabel,
} from "../../lib/utils/catalog/service-terms";
import { useGallery } from "../../lib/services/catalog/use-gallery";
import { validateServiceDetails } from "../../lib/utils/catalog/details-validation";
import { validateServiceTerms } from "../../lib/utils/catalog/service-terms";
import { CatalogStudioEditor } from "./CatalogStudioEditor";
import { CatalogCard } from "./CatalogCard";
import { ServiceDetail } from "./CatalogContent";
import { CatalogPhotosField } from "./CatalogPhotosField";
import {
  ServiceDetailsFields,
  type ServiceDraft,
} from "./ServiceDetailsFields";

const content = (version: AdminService | null): ServiceDraft => ({
  name: version?.name ?? "",
  description: version?.description ?? "",
  eventType: version?.eventType ?? null,
  category: version?.category ?? null,
  providerType: version?.providerType ?? "in_house",
  availableQuantity: version?.availableQuantity ?? null,
  availableUnit: version?.availableUnit ?? null,
  minimumLeadDays: version?.minimumLeadDays,
  ...(version ? serviceTerms(version) : {}),
  ...(version?.pricingMode === "base_excess" &&
  version.includedPax != null &&
  version.includedMinutes != null
    ? { pricingChoice: "both" as const }
    : {}),
});

/** Request body with only the fields the chosen pricing uses. */
function writable(
  form: ServiceDraft,
  galleryMediaIds: string[] | undefined,
): ServiceContent {
  const mode = form.pricingMode ?? "base_excess";
  const rateUnit = mode === "rate" ? (form.rateUnit ?? "pax") : null;

  const { pricingChoice: _pricingChoice, ...values } = form;

  return {
    ...values,
    pricingMode: mode,
    rateUnit,
    minimumPax: rateUnit === "pax" ? (form.minimumPax ?? null) : null,
    ...(galleryMediaIds ? { galleryMediaIds } : {}),
  };
}

function serviceMetadata(item: ServiceContent) {
  const excess = serviceTermsExcessLabel(item);

  return [
    { label: "Price", value: serviceTermsPriceLabel(item) },
    ...(excess ? [{ label: "Terms", value: excess }] : []),
  ];
}

export function ServiceCard({
  item,
  action,
}: {
  item: ServiceContent & { imageUrl?: string | null };
  action?: ReactNode;
}) {
  return (
    <CatalogCard
      image={item.imageUrl ? catalogMediaSrc(item.imageUrl) : undefined}
      eyebrow="Event service"
      title={item.name || "Untitled service"}
      description={item.description}
      metadata={serviceMetadata(item)}
      eventTypeBadge={item.eventType ? EVENT_TYPE_LABELS[item.eventType] : null}
      action={action}
    />
  );
}

export function ServiceEditor({
  initial,
  onSave,
  onClose,
  onSaved,
  organizerSlug,
}: {
  initial: AdminService | null;
  organizerSlug?: string;
  catalogScope?: "organizer";
  onSave: (
    form: ServiceContent,
    thumbnailId: string | null | undefined,
  ) => Promise<void>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft] = useState(() => content(initial));

  const gallery = useGallery(initial, organizerSlug);

  return (
    <CatalogStudioEditor<ServiceDraft>
      initial={draft}
      entity="service"
      isNew={!initial}
      onClose={onClose}
      onSaved={onSaved}
      gallery={gallery}
      onSave={(form) =>
        onSave(writable(form, gallery.galleryMediaIds), gallery.mediaId)
      }
      validate={(form) =>
        validateServiceDetails(form) ??
        validateServiceTerms({
          ...form,
          minimumPax:
            form.pricingMode === "rate" && form.rateUnit === "pax"
              ? form.minimumPax
              : null,
          rateUnit: form.rateUnit ?? "pax",
        }) ??
        (!initial && !gallery.coverId ? "Add at least one photo." : undefined)
      }
      renderFields={(form, setForm) => (
        <ServiceDetailsFields
          content={form}
          onChange={setForm}
          photos={<CatalogPhotosField gallery={gallery} name={form.name} />}
        />
      )}
      renderPreview={(form) => (
        <ServiceDetail
          preview
          item={{ ...writable(form, undefined), ...gallery.preview }}
        />
      )}
    />
  );
}
