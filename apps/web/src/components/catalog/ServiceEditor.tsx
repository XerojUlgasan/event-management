import { useState, type ReactNode } from "react";
import type {
  AdminService,
  ServiceContent,
} from "../../lib/data/catalog/services";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import {
  serviceTermsExcessLabel,
  serviceTermsPriceLabel,
} from "../../lib/utils/catalog/service-terms";
import { useThumbnail } from "../../lib/services/catalog/use-thumbnail";
import { validateServiceDetails } from "../../lib/utils/catalog/details-validation";
import { validateServiceTerms } from "../../lib/utils/catalog/service-terms";
import { newCatalogSection } from "./catalog-section-utils";
import { CatalogStudioEditor } from "./CatalogStudioEditor";
import { CatalogCard } from "./CatalogCard";
import { ServiceCanvas } from "./CatalogContent";
import { ServiceDetailsFields } from "./ServiceDetailsFields";

const content = (version: AdminService | null): ServiceContent => ({
  name: version?.name ?? "",
  description: version?.description ?? "",
  hourlyRatePesos: version?.hourlyRatePesos ?? null,
  fixedPricePesos: version?.fixedPricePesos ?? null,
  includedHours: version?.includedHours ?? null,
  sections: version?.sections?.length
    ? version.sections
    : [newCatalogSection()],
  eventType: version?.eventType ?? null,
  category: version?.category ?? null,
  providerType: version?.providerType ?? "in_house",
  availableQuantity: version?.availableQuantity ?? null,
  availableUnit: version?.availableUnit ?? null,
  minimumLeadDays: version?.minimumLeadDays,
  pricingMode: version?.pricingMode,
  basePriceMinor: version?.basePriceMinor,
  includedPax: version?.includedPax ?? null,
  includedMinutes: version?.includedMinutes ?? null,
  extraPaxRateMinor: version?.extraPaxRateMinor ?? null,
  extraHourRateMinor: version?.extraHourRateMinor ?? null,
  maximumPax: version?.maximumPax ?? null,
  maximumMinutes: version?.maximumMinutes ?? null,
});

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
      eventTypeBadge={item.eventType ?? null}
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

  const thumbnail = useThumbnail(initial?.imageUrl, organizerSlug);

  return (
    <CatalogStudioEditor<ServiceContent>
      initial={draft}
      entity="service"
      title="Service"
      onClose={onClose}
      onSaved={onSaved}
      thumbnail={thumbnail}
      saveLabel="Save service"
      nameBadge={(c) => (c.eventType ? <span>{c.eventType}</span> : null)}
      onSave={(form) =>
        onSave(
          {
            ...form,
            // Structured terms are authoritative; keep legacy mirrors clear so
            // stale whole-peso rates cannot contradict the new pricing fields.
            hourlyRatePesos: null,
            fixedPricePesos: null,
            includedHours: null,
          },
          thumbnail.mediaId,
        )
      }
      validate={(form) =>
        validateServiceDetails(form) ?? validateServiceTerms(form)
      }
      renderFields={(form, setForm) => (
        <ServiceDetailsFields content={form} onChange={setForm} />
      )}
      renderPreview={(form) => <ServiceCanvas item={form} />}
    />
  );
}
