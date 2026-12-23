import {
  CatalogCanvas,
  Markdown,
  CatalogSections,
  CatalogWidgetContent,
} from "@event-management/ui";
import type {
  CatalogSection,
  CatalogWidget,
  PackageAddonService,
  PackageContent,
  PackageInclusion,
  ResolvedPackageInclusion,
  ServiceContent,
} from "@event-management/contracts/catalog";
import type { ReactNode } from "react";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import {
  formatPesosFromMinor,
  priceLabel,
  servicePricingLabels,
} from "../../lib/utils/formatting/money";
import {
  serviceLimitCopy,
  serviceTermsExcessLabel,
  serviceTermsPriceLabel,
} from "../../lib/utils/catalog/service-terms";
import "../../styles/catalog/catalog-content.css";
import "../../styles/catalog/studio-editor.css";
import { useCatalogNavigation } from "./catalog-navigation-context";

const resolveWidget = (widget: CatalogWidget): CatalogWidget => ({
  ...widget,
  media: widget.media
    ? { ...widget.media, url: catalogMediaSrc(widget.media.url) }
    : null,
  package: widget.package
    ? {
        ...widget.package,
        imageUrl: widget.package.imageUrl
          ? catalogMediaSrc(widget.package.imageUrl)
          : null,
      }
    : widget.package,
  service: widget.service
    ? {
        ...widget.service,
        imageUrl: widget.service.imageUrl
          ? catalogMediaSrc(widget.service.imageUrl)
          : null,
      }
    : widget.service,
});

export const resolveSections = (sections: CatalogSection[]): CatalogSection[] =>
  sections.map((section) => ({
    ...section,
    widgets: section.widgets.map(resolveWidget),
  }));

// URL resolution belongs to the app; presentation is shared with public SSR.
export function WidgetContent({
  widget,
  editor = false,
  mediaPlaceholder,
  includedService = false,
}: {
  widget: CatalogWidget;
  editor?: boolean;
  includedService?: boolean;
  mediaPlaceholder?: ReactNode;
}) {
  return (
    <CatalogWidgetContent
      widget={resolveWidget(widget)}
      editor={editor}
      includedService={includedService}
      mediaPlaceholder={mediaPlaceholder}
    />
  );
}

const UNIT_LABELS: Record<string, string> = {
  pax: "per guest",
  hour: "per hour",
  item: "per item",
  team: "per team",
  event: "per event",
};

const inclusionDetail = (inclusion: PackageInclusion) => {
  if (inclusion.type === "service") {
    const parts: string[] = [];

    if (inclusion.pax != null) parts.push(`${inclusion.pax} guests`);
    if (inclusion.minutes != null)
      parts.push(`${Math.round(inclusion.minutes / 60)} hours`);

    return parts.length ? parts.join(" · ") : "Included service";
  }

  if (inclusion.type === "item")
    return `${inclusion.quantity} ${UNIT_LABELS[inclusion.unit] ?? inclusion.unit} · ${inclusion.name}`;

  return inclusion.text;
};

const resolvedInclusionDetail = (inclusion: ResolvedPackageInclusion) => {
  if (inclusion.type === "service") {
    const parts: string[] = [];

    if (inclusion.pax != null) parts.push(`${inclusion.pax} guests`);
    if (inclusion.minutes != null)
      parts.push(`${Math.round(inclusion.minutes / 60)} hours`);

    return parts.length ? parts.join(" · ") : "Included service";
  }

  if (inclusion.type === "item")
    return `${inclusion.quantity} ${UNIT_LABELS[inclusion.unit] ?? inclusion.unit} · ${inclusion.name}`;

  return inclusion.text;
};

type InclusionRow = { key: string; title: string; detail: string | null };

function PackageStructuredDetails({ item }: { item: PackageContent }) {
  const inclusions: InclusionRow[] = item.details?.inclusions.length
    ? item.details.inclusions.map((inclusion, index) => ({
        key: `resolved-${index}`,
        title:
          inclusion.type === "service"
            ? (inclusion.name ?? "Included service")
            : inclusion.type === "item"
              ? inclusion.name
              : inclusion.text,
        detail:
          inclusion.type === "note"
            ? null
            : resolvedInclusionDetail(inclusion),
      }))
    : (item.contents?.inclusions ?? []).map((inclusion, index) => ({
        key: `raw-${index}`,
        title:
          inclusion.type === "service"
            ? "Included service"
            : inclusion.type === "item"
              ? inclusion.name
              : inclusion.text,
        detail: inclusion.type === "note" ? null : inclusionDetail(inclusion),
      }));

  const exclusions = item.contents?.exclusions ?? [];
  const venue = item.details?.venue ?? null;
  const durationHours =
    item.durationMinutes != null ? item.durationMinutes / 60 : null;
  const downPayment =
    item.defaultDownPaymentMinor != null && item.defaultDownPaymentMinor > 0
      ? formatPesosFromMinor(item.defaultDownPaymentMinor)
      : null;

  const hasStructured =
    inclusions.length > 0 ||
    exclusions.length > 0 ||
    venue != null ||
    durationHours != null ||
    downPayment != null;

  if (!hasStructured) return null;

  return (
    <div className="catalog-package-details">
      {(inclusions.length > 0 || exclusions.length > 0) && (
        <section className="catalog-package-contents">
          {inclusions.length > 0 && (
            <div>
              <h2>What&apos;s included</h2>
              <ul className="catalog-inclusion-list">
                {inclusions.map((inclusion) => (
                  <li key={inclusion.key}>
                    <strong>{inclusion.title}</strong>
                    {inclusion.detail && <span>{inclusion.detail}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {exclusions.length > 0 && (
            <div>
              <h2>What&apos;s not included</h2>
              <ul className="catalog-inclusion-list catalog-exclusion-list">
                {exclusions.map((exclusion, index) => (
                  <li key={index}>{exclusion}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
      {venue && (
        <section className="catalog-package-venue">
          <h2>Venue</h2>
          <p>
            <strong>{venue.name}</strong>
            {venue.location ? ` · ${venue.location}` : ""}
            {venue.fixedPricePesos != null
              ? ` · ${priceLabel({ amountMinor: venue.fixedPricePesos * 100 }).replace(/ total$/, "")}`
              : ""}
          </p>
          {item.venueIsOptional === false && <p>Venue is required.</p>}
        </section>
      )}
      {(durationHours != null || downPayment != null) && (
        <section className="catalog-package-estimate">
          <h2>Estimate</h2>
          <dl>
            <div>
              <dt>Package price</dt>
              <dd>{priceLabel(item.price)}</dd>
            </div>
            {durationHours != null && (
              <div>
                <dt>Duration</dt>
                <dd>{durationHours} hours</dd>
              </div>
            )}
            <div>
              <dt>Guests</dt>
              <dd>Up to {item.maxGuests}</dd>
            </div>
            {downPayment && (
              <div>
                <dt>Down payment</dt>
                <dd>{downPayment}</dd>
              </div>
            )}
          </dl>
        </section>
      )}
    </div>
  );
}

export function PackageCanvas({
  item,
  titleAs: Title = "h1",
  organizerName,
  bookingAction,
  historicalAddons,
}: {
  item: PackageContent;
  titleAs?: "h1" | "h3";
  organizerName?: string | null;
  historicalAddons?: PackageAddonService[];
  bookingAction?: ReactNode;
}) {
  const openCatalog = useCatalogNavigation();

  return (
    <CatalogCanvas>
      <div className="catalog-detail-intro">
        <span>The {organizerName ?? "SALIKHA"} collection</span>
        <Title>{item.name || "Untitled package"}</Title>
        {item.description && <p>{item.description}</p>}
        <div className="catalog-detail-meta">
          <strong>{priceLabel(item.price)}</strong>
          <strong>Up to {item.maxGuests} guests</strong>
          {item.eventType && <span>{item.eventType}</span>}
        </div>
        {bookingAction && (
          <div className="catalog-detail-action">{bookingAction}</div>
        )}
      </div>
      <PackageStructuredDetails item={item} />
      <CatalogSections
        sections={resolveSections(item.sections)}
        includedServices
        onOpenService={
          openCatalog
            ? (id) => openCatalog({ entity: "service", id })
            : undefined
        }
        onOpenPackage={
          openCatalog
            ? (id) => openCatalog({ entity: "package", id })
            : undefined
        }
      />
      {!!historicalAddons?.length && (
        <section className="catalog-addons">
          <h2>Historical add-on services</h2>
          <div className="catalog-addons-grid">
            {historicalAddons.map((addon) => {
              const pricing = servicePricingLabels(addon);
              const widget: CatalogWidget = {
                id: addon.id,
                type: "service",
                x: 0,
                y: 0,
                w: 6,
                h: 5,
                markdown: "",
                media: null,
                alt: "",
                caption: "",
                autoplay: false,
                serviceId: addon.serviceId,
                service: addon.service,
              };

              return (
                <article className="catalog-addon" key={addon.id}>
                  {addon.service ? (
                    <CatalogWidgetContent
                      widget={resolveWidget(widget)}
                      onOpenService={
                        openCatalog
                          ? (id) => openCatalog({ entity: "service", id })
                          : undefined
                      }
                    />
                  ) : (
                    <p>Unavailable service</p>
                  )}
                  <p className="catalog-addon-pricing">
                    <strong>{pricing.price}</strong>
                    {pricing.excess && <span>{pricing.excess}</span>}
                  </p>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </CatalogCanvas>
  );
}

export function ServiceCanvas({
  item,
  bookingAction,
}: {
  item: ServiceContent;
  bookingAction?: ReactNode;
}) {
  const price = serviceTermsPriceLabel(item);
  const excess = serviceTermsExcessLabel(item);
  const limitCopy = serviceLimitCopy(item);
  const openCatalog = useCatalogNavigation();

  const meta: { label: string; value: string }[] = [];

  if (item.category) meta.push({ label: "Category", value: item.category });
  if (item.availableQuantity != null)
    meta.push({
      label: "Availability",
      value: `${item.availableQuantity}${item.availableUnit ? ` ${item.availableUnit}` : ""}`,
    });
  if (item.minimumLeadDays)
    meta.push({
      label: "Lead time",
      value: `${item.minimumLeadDays} day${item.minimumLeadDays === 1 ? "" : "s"}`,
    });

  return (
    <CatalogCanvas>
      <div className="catalog-detail-intro">
        <h1>{item.name || "Untitled service"}</h1>
        <div className="catalog-detail-summary">
          <Markdown source={item.description} />
        </div>
        <div className="catalog-detail-meta">
          <strong>{price}</strong>
          {excess && <span>{excess}</span>}
          {item.eventType && <span>{item.eventType}</span>}
        </div>
        {limitCopy && <p className="catalog-limit-copy">{limitCopy}</p>}
        {meta.length > 0 && (
          <dl className="catalog-service-meta">
            {meta.map(({ label, value }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {bookingAction && (
          <div className="catalog-detail-action">{bookingAction}</div>
        )}
      </div>
      <CatalogSections
        sections={resolveSections(item.sections)}
        onOpenService={
          openCatalog
            ? (id) => openCatalog({ entity: "service", id })
            : undefined
        }
        onOpenPackage={
          openCatalog
            ? (id) => openCatalog({ entity: "package", id })
            : undefined
        }
      />
    </CatalogCanvas>
  );
}
