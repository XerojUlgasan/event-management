import { useState, type ReactNode } from "react";
import type {
  AdminService,
  ServiceContent,
} from "../../lib/data/catalog/services";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { servicePricingLabels } from "../../lib/utils/formatting/money";
import { useThumbnail } from "../../lib/services/catalog/use-thumbnail";
import { validateServiceDetails } from "../../lib/utils/catalog/details-validation";
import { CatalogEditor, newCatalogSection } from "./CatalogEditor";
import { CatalogCard, CatalogCardActions } from "./CatalogCard";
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
});

function serviceMetadata(item: ServiceContent) {
  const pricing = servicePricingLabels(item);

  return [
    {
      label: pricing.excess ? "Fixed price" : "Hourly rate",
      value: pricing.price,
    },
    ...(pricing.excess ? [{ label: "Extra time", value: pricing.excess }] : []),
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
  catalogScope,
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
    <CatalogEditor
      initial={draft}
      entity="service"
      nameBadge={(c) => (c.eventType ? <span>{c.eventType}</span> : null)}
      onClose={onClose}
      onSave={(form) => onSave(form, thumbnail.mediaId)}
      thumbnail={thumbnail}
      organizerSlug={organizerSlug}
      catalogScope={catalogScope}
      setupMetadata={initial ? undefined : serviceMetadata}
      onSaved={onSaved}
      validate={validateServiceDetails}
      validateCanvas={(form) => {
        if (
          !form.sections.some((section) =>
            section.widgets.some(
              (widget) => widget.type === "photo" && widget.media,
            ),
          )
        )
          return "Add a service image before saving.";
      }}
      renderDetails={(form, setForm) => (
        <ServiceDetailsFields content={form} onChange={setForm} />
      )}
      renderPreview={(form, mode) =>
        mode === "customer" ? (
          <ServiceCanvas item={form} />
        ) : (
          <div className="pe-card-preview">
            <ServiceCard
              item={{ ...form, imageUrl: thumbnail.previewUrl }}
              action={
                <CatalogCardActions
                  name={form.name}
                  status={{ tone: "success", label: "Published" }}
                />
              }
            />
          </div>
        )
      }
    />
  );
}
