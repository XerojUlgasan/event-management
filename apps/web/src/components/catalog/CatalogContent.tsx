import {
  Button,
  CatalogHeadline,
  ChecklistRows,
  DetailRows,
  Icon,
  Markdown,
  MetaInline,
  PhotoGallery,
  PriceSummaryCard,
  PriceSummaryRow,
  QuantityStepper,
  SectionNav,
  type ChecklistItem,
  type DetailRow,
  type MetaInlineItem,
} from "@event-management/ui";
import type {
  PackageContent,
  ServiceContent,
} from "@event-management/contracts/catalog";
import { EVENT_TYPE_LABELS } from "@event-management/contracts/catalog-filters";
import {
  calculateServiceTotalMinor,
  type HouseRule,
} from "@event-management/contracts/catalog-service-terms";
import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import {
  serviceLimitCopy,
  serviceTerms,
  serviceTermsPriceLabel,
} from "../../lib/utils/catalog/service-terms";
import "../../styles/catalog/catalog-content.css";
import "../../styles/catalog/catalog-detail.css";
import { useCatalogNavigation } from "./catalog-navigation-context";

/** Organizer storefront path that linked listings open under, e.g. `/o/slug`. */
export const CatalogReferenceBase = createContext("");

type Gallery = { id: string; url: string }[];

type DetailProps = {
  /** Compact single column without page navigation, for narrow previews. */
  preview?: boolean;
  bookingAction?: ReactNode;
  organizerName?: string | null;
};

export type VenueContent = {
  name: string;
  description: string;
  location?: string | null;
  maxGuests?: number | null;
  fixedPricePesos?: number | null;
  includedMinutes?: number | null;
  overtimeRateMinor?: number | null;
  setupMinutes?: number | null;
  cleanupMinutes?: number | null;
  houseRules?: HouseRule[];
  imageUrl?: string | null;
  gallery?: Gallery;
};

const peso = (amountMinor: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: amountMinor % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(centavosToPesos(amountMinor));

const count = (value: number, unit: string) =>
  `${value} ${unit}${value === 1 ? "" : "s"}`;

const duration = (minutes: number) =>
  minutes % 30 === 0
    ? count(minutes / 60, "hour")
    : count(minutes, "minute");

/** The cover first, followed by the gallery without repeating it. */
const photosFor = (
  name: string,
  cover: string | null | undefined,
  gallery: Gallery = [],
) =>
  [...new Set([cover, ...gallery.map(({ url }) => url)])]
    .filter((url): url is string => Boolean(url))
    .map((url, index) => ({
      id: url,
      url: catalogMediaSrc(url),
      alt: index ? `${name} photo ${index + 1}` : name,
    }));

function useReference(preview: boolean) {
  const openCatalog = useCatalogNavigation();
  const base = useContext(CatalogReferenceBase);

  return (
    collection: "services" | "venues",
    name: string,
    listing?: { id: string; slug: string | null },
  ): Pick<ChecklistItem, "title" | "href"> => {
    if (openCatalog && listing && collection === "services")
      return {
        title: (
          <Button
            variant="link"
            onClick={() => openCatalog({ entity: "service", id: listing.id })}
          >
            {name}
          </Button>
        ),
      };

    // Previews sit beside unsaved forms, and venues only exist on storefronts.
    if (preview || !listing?.slug || (collection === "venues" && !base))
      return { title: name };

    const query = base ? "" : `?catalogId=${encodeURIComponent(listing.id)}`;

    return {
      title: name,
      href: `${base}/${collection}/${encodeURIComponent(listing.slug)}${query}`,
    };
  };
}

type DetailSection = { id: string; label: string };

function CatalogDetail({
  id,
  name,
  eyebrow,
  description,
  meta,
  photos,
  price,
  sections,
  main,
  aside,
  preview = false,
  bookingAction,
  organizerName,
}: DetailProps & {
  id: string;
  name: string;
  eyebrow: string;
  description: ReactNode;
  meta: MetaInlineItem[];
  photos: ReturnType<typeof photosFor>;
  price: {
    label: string;
    amount: string;
    unit?: string;
    note?: ReactNode;
  };
  sections: DetailSection[];
  main: ReactNode;
  aside?: (action: ReactNode) => ReactNode;
}) {
  const overview = `${id}overview`;
  const [active, setActive] = useState(overview);
  const actionRef = useRef<HTMLDivElement>(null);

  // One booking flow per page: the estimate button opens the hero action.
  const estimateAction =
    !preview && bookingAction ? (
      <Button
        onClick={() =>
          actionRef.current?.querySelector<HTMLElement>("button, a")?.click()
        }
      >
        Inquire with this estimate
        <Icon name="arrow" size={18} />
      </Button>
    ) : undefined;

  const asideContent = aside?.(estimateAction);

  return (
    <div
      className={`catalog-detail ui-catalog-theme${preview ? " catalog-detail-preview" : ""}`}
    >
      {!preview && (
        <SectionNav
          sticky
          activeId={active}
          onSelect={setActive}
          items={[{ id: overview, label: "Overview" }, ...sections]}
        />
      )}
      <div className="catalog-detail-hero" id={overview}>
        <PhotoGallery photos={photos} aria-label={`${name} photos`} />
        <div className="catalog-detail-copy">
          <CatalogHeadline
            title={name}
            eyebrow={eyebrow}
            level={preview ? 2 : 1}
          />
          {description}
          {meta.length > 0 && <MetaInline items={meta} />}
          <div className="catalog-detail-price">
            <p>{price.label}</p>
            <p className="catalog-detail-amount">
              <strong>{price.amount}</strong>
              {price.unit && <span>{price.unit}</span>}
            </p>
            {price.note && <p>{price.note}</p>}
          </div>
          {bookingAction && (
            <div className="catalog-detail-cta" ref={actionRef}>
              {bookingAction}
            </div>
          )}
        </div>
      </div>
      {(sections.length > 0 || asideContent) && (
        <div
          className={`catalog-detail-body${asideContent ? "" : " catalog-detail-body-single"}`}
        >
          <div className="catalog-detail-main">{main}</div>
          {asideContent && (
            <div className="catalog-detail-aside">{asideContent}</div>
          )}
        </div>
      )}
      {!preview && (
        <div className="catalog-detail-crumbs">
          <p>
            {organizerName ?? "SALIKHA"} <span aria-hidden="true">/</span>{" "}
            {name}
          </p>
          <a href={`#${overview}`}>Back to top</a>
        </div>
      )}
    </div>
  );
}

function Block({
  id,
  title,
  preview,
  children,
}: {
  id: string;
  title: string;
  preview?: boolean;
  children: ReactNode;
}) {
  const Heading = preview ? "h3" : "h2";

  return (
    <section id={id} aria-labelledby={`${id}title`}>
      <Heading id={`${id}title`}>{title}</Heading>
      {children}
    </section>
  );
}

const INCLUSION_UNITS = {
  pax: "guest",
  hour: "hour",
  item: "item",
  team: "team",
  event: "event",
} as const;

export function PackageDetail({
  item,
  preview = false,
  bookingAction,
  organizerName,
}: DetailProps & { item: PackageContent & { imageUrl?: string | null } }) {
  const id = useId();
  const reference = useReference(preview);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const name = item.name || "Untitled package";
  const resolved = item.details?.inclusions ?? [];

  const inclusions =
    item.contents?.inclusions ??
    resolved.map((entry) =>
      entry.type === "service"
        ? { ...entry, service_id: entry.serviceId }
        : entry,
    );

  const rows: ChecklistItem[] = [];
  const notes: string[] = [];
  const venue = item.details?.venue;

  if (venue && (item.venueId === undefined || item.venueId === venue.id))
    rows.push({
      id: venue.id,
      ...reference("venues", venue.name, venue),
      detail: item.venueIsOptional ? "Optional venue" : "Venue",
    });

  inclusions.forEach((inclusion, index) => {
    if (inclusion.type === "note") {
      notes.push(inclusion.text);
    } else if (inclusion.type === "item") {
      rows.push({
        id: `item-${index}`,
        title: inclusion.name,
        detail: count(inclusion.quantity, INCLUSION_UNITS[inclusion.unit]),
      });
    } else {
      const match = resolved.find(
        (entry) =>
          entry.type === "service" && entry.serviceId === inclusion.service_id,
      );

      const service = match?.type === "service" ? match : undefined;
      const detail = [
        inclusion.pax != null && count(inclusion.pax, "guest"),
        inclusion.minutes != null && duration(inclusion.minutes),
      ]
        .filter(Boolean)
        .join(" · ");

      rows.push({
        id: `service-${index}`,
        ...reference(
          "services",
          service?.name ?? "Included service",
          service && { id: service.serviceId, slug: service.slug },
        ),
        detail: detail || undefined,
      });
    }
  });

  const exclusions = item.contents?.exclusions ?? [];
  const addons = item.addons ?? [];
  const base = item.price?.amountMinor;

  const extras = addons.reduce(
    (total, addon) => total + addon.priceMinor * (quantities[addon.id] ?? 0),
    0,
  );

  const hasInclusions = rows.length > 0 || notes.length > 0;

  const sections = [
    hasInclusions && { id: `${id}inclusions`, label: "Inclusions" },
    exclusions.length > 0 && { id: `${id}exclusions`, label: "Exclusions" },
    addons.length > 0 && { id: `${id}addons`, label: "Add-ons" },
  ].filter((section): section is DetailSection => Boolean(section));

  const meta: MetaInlineItem[] = [];

  if (item.maxGuests)
    meta.push({
      id: "guests",
      icon: "users",
      label: `Up to ${count(item.maxGuests, "guest")}`,
    });

  if (item.durationMinutes)
    meta.push({
      id: "duration",
      icon: "clock",
      label: duration(item.durationMinutes),
    });

  return (
    <CatalogDetail
      id={id}
      name={name}
      eyebrow={
        item.eventType && item.eventType !== "Other"
          ? `${EVENT_TYPE_LABELS[item.eventType]} package`
          : "Package"
      }
      description={
        item.description && (
          <p className="catalog-detail-description">{item.description}</p>
        )
      }
      meta={meta}
      photos={photosFor(name, item.imageUrl, item.gallery)}
      price={{
        label: "Base price",
        amount: base ? peso(base) : "Price on request",
        note: item.defaultDownPaymentMinor ? (
          <>
            The required{" "}
            <strong>{peso(item.defaultDownPaymentMinor)} down payment</strong>{" "}
            counts toward your total.
          </>
        ) : undefined,
      }}
      sections={sections}
      main={
        <>
          {hasInclusions && (
            <Block
              id={`${id}inclusions`}
              title="What’s included"
              preview={preview}
            >
              <ChecklistRows items={rows} />
              {notes.map((note, index) => (
                <p className="catalog-detail-note" key={index}>
                  {note}
                </p>
              ))}
            </Block>
          )}
          {exclusions.length > 0 && (
            <Block
              id={`${id}exclusions`}
              title="What’s excluded"
              preview={preview}
            >
              <ChecklistRows
                tone="excluded"
                variant="inline"
                items={exclusions.map((title, index) => ({
                  id: String(index),
                  title,
                }))}
              />
            </Block>
          )}
        </>
      }
      aside={
        addons.length
          ? (action) => (
              <PriceSummaryCard
                id={`${id}addons`}
                title="Optional add-ons"
                headingLevel={preview ? 3 : 2}
                items={
                  base
                    ? [
                        {
                          id: "base",
                          label: "Base price",
                          value: peso(base),
                        },
                        {
                          id: "addons",
                          label: "Add-ons",
                          value: peso(extras),
                        },
                      ]
                    : undefined
                }
                total={{
                  label: "Estimated total",
                  value: base ? peso(base + extras) : "Price on request",
                }}
                action={action}
              >
                {addons.map((addon) => (
                  <PriceSummaryRow
                    key={addon.id}
                    label={addon.label}
                    hint={`${peso(addon.priceMinor)} per ${addon.unit}`}
                  >
                    <QuantityStepper
                      label={addon.label}
                      value={quantities[addon.id] ?? 0}
                      max={9999}
                      onChange={(value) =>
                        setQuantities((current) => ({
                          ...current,
                          [addon.id]: value,
                        }))
                      }
                    />
                  </PriceSummaryRow>
                ))}
              </PriceSummaryCard>
            )
          : undefined
      }
      preview={preview}
      bookingAction={bookingAction}
      organizerName={organizerName}
    />
  );
}

const sentence = (value: string) => {
  const words = value.replaceAll("_", " ");

  return words.charAt(0).toUpperCase() + words.slice(1);
};

const bigMinor = (value: number | null | undefined) =>
  value == null ? null : BigInt(value);

export function ServiceDetail({
  item,
  preview = false,
  bookingAction,
  organizerName,
}: DetailProps & { item: ServiceContent & { imageUrl?: string | null } }) {
  const id = useId();
  const [guestCount, setGuestCount] = useState<number | null>(null);
  const [hourCount, setHourCount] = useState<number | null>(null);
  const name = item.name || "Untitled service";

  const flat =
    item.pricingMode == null && item.basePriceMinor == null && item.pricing
      ? { ...item, ...item.pricing }
      : item;
  // Legacy hourly-only services predate pricing modes.
  const legacyHourly =
    flat.pricingMode == null &&
    flat.basePriceMinor == null &&
    flat.fixedPricePesos == null &&
    flat.hourlyRatePesos != null;
  const terms = serviceTerms(flat);
  const mode =
    flat.pricingMode === "rate" || legacyHourly ? "rate" : terms.pricingMode;
  const rateUnit = legacyHourly ? "hour" : (flat.rateUnit ?? null);
  const base = legacyHourly
    ? pesosToCentavos(flat.hourlyRatePesos ?? 0)
    : mode === "rate"
      ? (flat.basePriceMinor ?? null)
      : terms.basePriceMinor;
  const { maximumPax, maximumMinutes, extraPaxRateMinor, extraHourRateMinor } =
    terms;
  const includedPax = mode === "base_excess" ? terms.includedPax : null;
  const includedMinutes = mode === "base_excess" ? terms.includedMinutes : null;
  const minimumPax = flat.minimumPax ?? null;

  const included = [
    includedPax != null && count(includedPax, "guest"),
    includedMinutes != null && duration(includedMinutes),
  ].filter((part): part is string => Boolean(part));

  const unit =
    base == null
      ? undefined
      : mode === "rate"
        ? `per ${rateUnit === "hour" ? "hour" : "guest"}`
        : mode === "fixed"
          ? "per booking"
          : included.length
            ? `for ${included.join(" or ")}`
            : "base price";

  const asksGuests =
    mode === "rate"
      ? rateUnit === "pax"
      : mode === "base_excess" &&
        (includedPax != null || extraPaxRateMinor != null);
  const asksHours =
    mode === "rate"
      ? rateUnit === "hour"
      : mode === "base_excess" &&
        (includedMinutes != null || extraHourRateMinor != null);
  const maxGuests = maximumPax ?? 9999;
  const maxHours = maximumMinutes
    ? Math.max(1, Math.floor(maximumMinutes / 60))
    : 999;
  const minGuests = Math.min(maxGuests, minimumPax ?? 1);
  const guests =
    guestCount ?? Math.min(maxGuests, minimumPax ?? includedPax ?? 1);
  const hours =
    hourCount ??
    Math.min(maxHours, Math.max(1, Math.floor((includedMinutes ?? 60) / 60)));

  const result =
    base != null && (asksGuests || asksHours)
      ? calculateServiceTotalMinor({
          pricingMode: mode,
          rateUnit,
          minimumPax,
          basePriceMinor: BigInt(base),
          pax: asksGuests ? guests : null,
          minutes: asksHours ? hours * 60 : null,
          includedPax,
          includedMinutes,
          extraPaxRateMinor: bigMinor(extraPaxRateMinor),
          extraHourRateMinor: bigMinor(extraHourRateMinor),
          maximumPax,
          maximumMinutes,
        })
      : null;

  const formula = () => {
    if (!result?.ok || base == null) return undefined;

    if (mode === "rate")
      return `${rateUnit === "pax" ? count(result.billedPax ?? guests, "guest") : count(hours, "hour")} × ${peso(base)}`;

    return [
      `${peso(base)} base`,
      result.extraPax > 0 &&
        `${count(result.extraPax, "extra guest")} × ${peso(extraPaxRateMinor ?? 0)}`,
      result.extraHours > 0 &&
        `${count(result.extraHours, "extra hour")} × ${peso(extraHourRateMinor ?? 0)}`,
    ]
      .filter(Boolean)
      .join(" + ");
  };

  const rows: DetailRow[] = [];

  const row = (rowId: string, label: string, value: string) =>
    rows.push({ id: rowId, label, value });

  if (item.providerType)
    row(
      "provider",
      "Provider",
      item.providerType === "supplier" ? "Supplier" : "In-house",
    );

  const availability =
    item.availableQuantity != null
      ? `${item.availableQuantity}${item.availableUnit ? ` ${item.availableUnit}` : ""}`
      : null;

  if (availability) row("available", "Available", availability);

  if (item.minimumLeadDays)
    row(
      "lead",
      "Lead time",
      `Book at least ${count(item.minimumLeadDays, "day")} ahead`,
    );

  if (item.eventType)
    row("event", "Event type", EVENT_TYPE_LABELS[item.eventType]);

  if (included.length) row("included", "Included", included.join(" or "));

  if (mode === "base_excess" && extraPaxRateMinor != null)
    row("extra-guest", "Extra guest", `${peso(extraPaxRateMinor)} per guest`);

  if (mode === "base_excess" && extraHourRateMinor != null)
    row("extra-hour", "Extra hour", `${peso(extraHourRateMinor)} per hour`);

  if (minimumPax) row("minimum", "Minimum", count(minimumPax, "guest"));

  const limit = serviceLimitCopy(flat);
  const meta: MetaInlineItem[] = [];

  if (availability)
    meta.push({ id: "available", icon: "users", label: availability });

  if (maximumPax)
    meta.push({
      id: "guests",
      icon: "users",
      label: `Up to ${count(maximumPax, "guest")}`,
    });

  if (item.minimumLeadDays)
    meta.push({
      id: "lead",
      icon: "calendar",
      label: `${count(item.minimumLeadDays, "day")}${item.minimumLeadDays === 1 ? "’s" : "’"} notice`,
    });

  const hasDetails = rows.length > 0 || Boolean(limit);

  const sections = [
    hasDetails && { id: `${id}details`, label: "Details" },
    result && { id: `${id}estimate`, label: "Estimate" },
  ].filter((section): section is DetailSection => Boolean(section));

  return (
    <CatalogDetail
      id={id}
      name={name}
      eyebrow={
        item.category && item.category !== "other"
          ? `${sentence(item.category)} service`
          : "Service"
      }
      description={
        item.description && (
          <div className="catalog-detail-description">
            <Markdown source={item.description} />
          </div>
        )
      }
      meta={meta}
      photos={photosFor(name, item.imageUrl, item.gallery)}
      price={{
        label: "Service rate",
        amount: base == null ? serviceTermsPriceLabel(flat) : peso(base),
        unit,
      }}
      sections={sections}
      main={
        hasDetails && (
          <Block
            id={`${id}details`}
            title="Service details"
            preview={preview}
          >
            <DetailRows items={rows} />
            {limit && <p className="catalog-detail-note">{limit}</p>}
          </Block>
        )
      }
      aside={
        result
          ? (action) => (
              <PriceSummaryCard
                id={`${id}estimate`}
                title="Estimate your total"
                headingLevel={preview ? 3 : 2}
                note={formula()}
                total={{
                  label: "Estimated total",
                  value: result.ok
                    ? peso(Number(result.totalMinor))
                    : "Price on request",
                }}
                action={action}
              >
                {asksGuests && (
                  <PriceSummaryRow label="Guests">
                    <QuantityStepper
                      label="Guests"
                      value={guests}
                      min={minGuests}
                      max={maxGuests}
                      onChange={setGuestCount}
                    />
                  </PriceSummaryRow>
                )}
                {asksHours && (
                  <PriceSummaryRow label="Hours">
                    <QuantityStepper
                      label="Hours"
                      value={hours}
                      min={1}
                      max={maxHours}
                      onChange={setHourCount}
                    />
                  </PriceSummaryRow>
                )}
              </PriceSummaryCard>
            )
          : undefined
      }
      preview={preview}
      bookingAction={bookingAction}
      organizerName={organizerName}
    />
  );
}

export function VenueDetail({
  item,
  preview = false,
  bookingAction,
  organizerName,
}: DetailProps & { item: VenueContent }) {
  const id = useId();
  const [extraHours, setExtraHours] = useState(0);
  const name = item.name || "Untitled venue";
  const base = item.fixedPricePesos
    ? pesosToCentavos(item.fixedPricePesos)
    : null;
  const overtime = item.overtimeRateMinor ?? null;
  const access: DetailRow[] = [];

  if (item.setupMinutes != null)
    access.push({
      id: "setup",
      label: "Setup before event",
      value: count(item.setupMinutes, "minute"),
    });

  if (item.cleanupMinutes != null)
    access.push({
      id: "cleanup",
      label: "Cleanup after event",
      value: count(item.cleanupMinutes, "minute"),
    });

  if (overtime != null)
    access.push({
      id: "overtime",
      label: "Overtime",
      value: `${peso(overtime)} per hour`,
    });

  const rules = item.houseRules ?? [];
  const hasDetails = access.length > 0 || rules.length > 0;
  const estimates = base != null && overtime != null;

  const sections = [
    hasDetails && { id: `${id}details`, label: "Details" },
    estimates && { id: `${id}estimate`, label: "Estimate" },
  ].filter((section): section is DetailSection => Boolean(section));

  const meta: MetaInlineItem[] = [];

  if (item.maxGuests)
    meta.push({
      id: "guests",
      icon: "users",
      label: `Up to ${count(item.maxGuests, "guest")}`,
    });

  if (item.includedMinutes)
    meta.push({
      id: "hours",
      icon: "clock",
      label: `${duration(item.includedMinutes)} included`,
    });

  return (
    <CatalogDetail
      id={id}
      name={name}
      eyebrow="Event venue"
      description={
        <>
          {item.description && (
            <p className="catalog-detail-description">{item.description}</p>
          )}
          {item.location && (
            <p className="catalog-detail-location">
              <Icon name="location" size={18} />
              {item.location}
            </p>
          )}
        </>
      }
      meta={meta}
      photos={photosFor(name, item.imageUrl, item.gallery)}
      price={{
        label: "Venue rate",
        amount: base == null ? "Price on request" : peso(base),
        unit:
          base != null && item.includedMinutes
            ? `for ${duration(item.includedMinutes)}`
            : undefined,
      }}
      sections={sections}
      main={
        hasDetails && (
          <div className="catalog-detail-stack" id={`${id}details`}>
            {access.length > 0 && (
              <Block
                id={`${id}access`}
                title="Access & overtime"
                preview={preview}
              >
                <DetailRows items={access} />
              </Block>
            )}
            {rules.length > 0 && (
              <Block id={`${id}rules`} title="House rules" preview={preview}>
                <DetailRows
                  items={rules.map((rule, index) => ({
                    id: String(index),
                    label: rule.title,
                    value: rule.rule,
                  }))}
                />
              </Block>
            )}
          </div>
        )
      }
      aside={
        estimates
          ? (action) => (
              <PriceSummaryCard
                id={`${id}estimate`}
                title="Estimate your total"
                headingLevel={preview ? 3 : 2}
                note={`${peso(base)} + ${extraHours} × ${peso(overtime)} overtime`}
                total={{
                  label: "Estimated total",
                  value: peso(base + extraHours * overtime),
                }}
                action={action}
              >
                <PriceSummaryRow label="Extra hours">
                  <QuantityStepper
                    label="Extra hours"
                    value={extraHours}
                    max={24}
                    onChange={setExtraHours}
                  />
                </PriceSummaryRow>
              </PriceSummaryCard>
            )
          : undefined
      }
      preview={preview}
      bookingAction={bookingAction}
      organizerName={organizerName}
    />
  );
}

/** @deprecated Use PackageDetail. */
export const PackageCanvas = PackageDetail;

/** @deprecated Use ServiceDetail. */
export const ServiceCanvas = ServiceDetail;
