import { MAX_BOOKING_ADDON_SERVICES } from "@event-management/contracts/limits/booking-requests";
import {
  Button,
  CatalogHeadline,
  ChecklistRows,
  DetailRows,
  Icon,
  Input,
  ListingCard,
  Markdown,
  MetaInline,
  PhotoGallery,
  PriceSummaryCard,
  PriceSummaryRow,
  QuantityStepper,
  type ChecklistItem,
  type DetailRow,
  type MetaInlineItem,
} from "@event-management/ui";
import type {
  PackageContent,
  CatalogPackage,
  ServiceContent,
} from "@event-management/contracts/catalog";
import { EVENT_TYPE_LABELS } from "@event-management/contracts/catalog-filters";
import { resolvePackageServiceTerms } from "@event-management/contracts/catalog-service-terms";
import type {
  HouseRule,
  PackageAddon,
  PackageContents,
} from "@event-management/contracts/catalog-service-terms";
import type { VenuePin } from "@event-management/contracts/organizer-catalog";
import {
  priceBookingDay,
  type BookingDayPriceInput,
} from "@event-management/contracts/booking-day-price";
import {
  chargesPerGuest,
  packageEventMinutes,
  venueExcessMinutes,
} from "@event-management/contracts/booking-day-choices";
import { createContext, useId, useState, type ReactNode } from "react";
import {
  maxInquiryGuests,
  type StorefrontEstimateChoices,
} from "../../lib/services/salikha/storefront-intent";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import {
  serviceTerms,
  serviceTermsPriceLabel,
} from "../../lib/utils/catalog/service-terms";
import { VenueMap } from "./VenueMap";
import { VenueLocationSummary } from "./VenueLocationSummary";
import "../../styles/catalog/catalog-detail.css";

/** Organizer storefront path that linked listings open under, e.g. `/o/slug`. */
export const CatalogReferenceBase = createContext("");

type Gallery = { id: string; url: string }[];

type RenderBookingActions = (
  hero: ReactNode,
  estimate?: ReactNode,
) => ReactNode;

type DetailProps = {
  /** Compact single column without page navigation, for narrow previews. */
  preview?: boolean;
  /** The inquiry form already owns these quantities. */
  showEstimator?: boolean;
  bookingAction?:
    | ReactNode
    | ((
        choices: StorefrontEstimateChoices | undefined,
        render: RenderBookingActions,
      ) => ReactNode);
  organizerName?: string | null;
};

export type VenueContent = {
  id?: string;
  name: string;
  description: string;
  location?: string | null;
  locationPin?: VenuePin | null;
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

const amountLabel = (amountMinor: number | null | undefined) =>
  amountMinor == null ? "Price on request" : peso(amountMinor);

function catalogEstimate(
  selection: Pick<BookingDayPriceInput, "guestCount"> &
    Partial<BookingDayPriceInput>,
) {
  try {
    return priceBookingDay({
      package: null,
      packageAddons: [],
      venue: null,
      services: [],
      ...selection,
    });
  } catch (cause) {
    if (!(cause instanceof RangeError)) throw cause;
  }
}

const totalLabel = (estimate: ReturnType<typeof catalogEstimate>) =>
  estimate?.lines.some(({ amountMinor }) => amountMinor !== null)
    ? peso(estimate.totalMinor)
    : "Price on request";

const count = (value: number, unit: string) =>
  `${value} ${unit}${value === 1 ? "" : "s"}`;

const duration = (minutes: number) =>
  minutes % 30 === 0 ? count(minutes / 60, "hour") : count(minutes, "minute");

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

function CatalogDetail({
  id,
  name,
  eyebrow,
  description,
  meta,
  photos,
  price,
  main,
  aside,
  estimateChoices,
  preview = false,
  bookingAction,
  organizerName,
  afterOverview,
}: DetailProps & {
  afterOverview?: ReactNode;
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
  main: ReactNode;
  aside?: (action: ReactNode) => ReactNode;
  estimateChoices?: StorefrontEstimateChoices;
}) {
  const overview = `${id}overview`;

  const render: RenderBookingActions = (hero, estimate) => {
    const asideContent = aside?.(preview ? undefined : estimate);

    return (
      <div
        className={`catalog-detail ui-catalog-theme${preview ? " catalog-detail-preview" : ""}`}
      >
        <div className="catalog-detail-hero" id={overview}>
          <PhotoGallery
            photos={photos}
            aria-label={`${name} photos`}
            coverOnly={preview}
          />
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
            {hero && <div className="catalog-detail-cta">{hero}</div>}
          </div>
        </div>
        {afterOverview}
        {(main || asideContent) && (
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
  };

  return typeof bookingAction === "function"
    ? bookingAction(estimateChoices, render)
    : render(bookingAction);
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
    <section aria-labelledby={`${id}title`}>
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
  initialGuests,
  showEstimator = true,
  preview = false,
  bookingAction,
  organizerName,
  afterOverview,
}: DetailProps & {
  afterOverview?: ReactNode;
  initialGuests?: number;
  item: (PackageContent | CatalogPackage) & {
    id?: string;
    imageUrl?: string | null;
  };
}) {
  const id = useId();

  const name = item.name || "Untitled package";
  const inclusions = item.contents?.inclusions ?? [];
  const rows: ChecklistItem[] = [];
  const notes: string[] = [];
  const venue = item.details?.venue;
  const venues = item.details?.venues ?? (venue ? [venue] : []);

  const services = [...(item.services ?? [])].sort(
    (a, b) => a.sortOrder - b.sortOrder,
  ) as (
    | CatalogPackage["services"][number]
    | NonNullable<PackageContent["services"]>[number]
  )[];

  inclusions.forEach((inclusion, index) => {
    if (inclusion.type === "note") notes.push(inclusion.text);
    else
      rows.push({
        id: `item-${index}`,
        title: inclusion.name,
        detail: count(inclusion.quantity, INCLUSION_UNITS[inclusion.unit]),
      });
  });
  const exclusions = item.contents?.exclusions ?? [];
  const addons = item.addons ?? [];
  const base = item.price?.amountMinor;

  // Older packages can have more than one guest add-on. Day pricing
  // uses the first guest rate for the event's additional guest count.
  const guestAddon = addons.find(({ unit }) => unit === "guest");

  const selectableAddons = addons.filter(
    (addon) => addon.unit !== "guest" || addon === guestAddon,
  );

  const includedGuests = item.maxGuests ?? 0;
  const [serviceQuantities, setServiceQuantities] = useState<
    Record<string, Record<string, number>>
  >({});

  const [quantities, setQuantities] = useState<Record<string, number>>({});

  const packageAddons = selectableAddons.flatMap(({ id: addonId, unit }) =>
    unit !== "guest" && quantities[addonId]
      ? [{ addonId, quantity: quantities[addonId] }]
      : [],
  );

  const durationMinutes = item.durationMinutes ?? null;
  const eventMinutes = packageEventMinutes(
    { durationMinutes, addons },
    packageAddons,
  );

  const optional = services.filter((row) => (row.addPriceMinor ?? 0) > 0);

  const included = services.filter((row) => !row.addPriceMinor);
  // Presence records opt-in, including a paid option with no excess or items.

  const serviceExtras = services.flatMap((row) => {
    if (row.addPriceMinor && !serviceQuantities[row.serviceId]) return [];

    if (!("standalone" in row)) return [];

    const terms = resolvePackageServiceTerms(row.standalone, row);
    const quantities = serviceQuantities[row.serviceId] ?? {};
    const extraHours = quantities["unit:hours"] ?? 0;
    const addons =
      (row as typeof row & { addons?: PackageAddon[] }).addons ?? [];

    return [
      {
        row,
        terms,
        addons,
        requestedPax:
          terms.includedPax == null
            ? undefined
            : terms.includedPax + (quantities["unit:pax"] ?? 0),
        requestedHours:
          terms.includedMinutes == null
            ? undefined
            : extraHours
              ? terms.includedMinutes / 60 + extraHours
              : Math.min(terms.includedMinutes, eventMinutes ?? Infinity) / 60,
        addonQuantities: addons
          .filter(
            (addon) => addon.unit === "item" && quantities[`item:${addon.id}`],
          )
          .map((addon) => ({
            addonId: addon.id,
            quantity: quantities[`item:${addon.id}`],
          })),
      },
    ];
  });

  const [attendance, setAttendance] = useState(
    String(initialGuests ?? (includedGuests || 1)),
  );
  const guestCount =
    /^\d+$/.test(attendance) &&
    Number(attendance) > 0 &&
    Number(attendance) <= maxInquiryGuests
      ? Number(attendance)
      : null;
  const requiredGuests = Math.max(guestCount ?? 0, includedGuests);

  const fits = (option: (typeof venues)[number], count = requiredGuests) =>
    option.maxGuests != null && option.maxGuests >= count;

  const [selectedVenue, setSelectedVenue] = useState<string>(() => {
    const valid = venues.filter((option) => fits(option));

    return valid.length === 1 ? valid[0].id : valid.length === 0 ? "none" : "";
  });

  const [venueDefaulted, setVenueDefaulted] = useState(true);
  const [venueWarning, setVenueWarning] = useState("");

  const selectedOption = venues.find((option) => option.id === selectedVenue);

  function changeAttendance(value: string) {
    setAttendance(value);
    const count = /^\d+$/.test(value)
      ? Math.max(Number(value), includedGuests)
      : includedGuests;

    const anyFits = venues.some((option) => fits(option, count));

    if ((selectedOption && !fits(selectedOption, count)) || !anyFits) {
      setSelectedVenue(anyFits ? "" : "none");
      setVenueDefaulted(true);
      setVenueWarning(
        anyFits
          ? "Your selected venue is too small. Choose a different venue or No venue."
          : venues.length
            ? "No included venue fits. The full package price applies."
            : "",
      );
    } else setVenueWarning("");
  }

  const estimate = catalogEstimate({
    guestCount,
    package: {
      id: item.id ?? id,
      name,
      priceMinor: base ?? null,
      includedGuests,
      durationMinutes,
      addons,
      venueId: item.venueId ?? venue?.id ?? null,
      includedServiceIds: included.map((entry) => entry.serviceId),
    },
    packageAddons,
    services: serviceExtras.map(
      ({
        row,
        terms,
        addons,
        requestedPax,
        requestedHours,
        addonQuantities,
      }) => ({
        ...row.standalone,
        id: row.serviceId,
        name: row.name,
        packageTerms: terms,
        addons,
        requestedPax,
        requestedHours,
        addonQuantities,
      }),
    ),
  });

  const timeProblems =
    estimate?.problems.filter(({ code }) => code === "package_service_time") ??
    [];

  const baseLine = estimate?.lines.find(
    ({ source, part }) => source === "package" && part === "base",
  );

  const extraLines =
    estimate?.lines.filter(({ part }) => part !== "base") ?? [];

  const extras = extraLines.reduce(
    (total, { amountMinor }) => total + (amountMinor ?? 0),
    0,
  );

  const estimateChoices: StorefrontEstimateChoices = {
    collection: "packages",
    guestCount: guestCount ?? undefined,
    venueDefaulted: selectedVenue ? venueDefaulted : undefined,
    ...(selectedVenue === "none"
      ? { venueKind: "none" as const, venueId: null }
      : selectedOption
        ? { venueKind: "included" as const, venueId: selectedOption.id }
        : {}),
    packageAddons,
    services: serviceExtras.map(
      ({ row, requestedPax, requestedHours, addonQuantities }) => ({
        serviceId: row.serviceId,
        requestedPax,
        requestedHours,
        addonQuantities,
      }),
    ),
  };

  function serviceCard(row: (typeof services)[number]) {
    if (!("standalone" in row)) return null;

    const terms = resolvePackageServiceTerms(row.standalone, row);
    const summary = [
      terms.includedPax != null &&
        count(terms.includedPax, "guest") + " included",
      terms.includedMinutes != null &&
        duration(terms.includedMinutes) + " included",
      terms.allowExtraGuests &&
        amountLabel(terms.extraPaxRateMinor) + " / extra guest",
      terms.allowExtraHours &&
        amountLabel(terms.extraHourRateMinor) + " / extra hour",
    ]
      .filter(Boolean)
      .join(" · ");

    return (
      <ListingCard
        key={row.serviceId}
        title={row.name}
        image={row.imageUrl ? catalogMediaSrc(row.imageUrl) : null}
        eyebrow={
          row.addPriceMinor
            ? "Optional · +" + peso(row.addPriceMinor)
            : "Included"
        }
        metadata={summary || undefined}
      />
    );
  }

  const hasInclusions =
    rows.length > 0 ||
    notes.length > 0 ||
    included.length > 0 ||
    venues.length > 0;

  const meta: MetaInlineItem[] = [];

  if (item.maxGuests)
    meta.push({
      id: "guests",
      icon: "users",
      label: `${count(item.maxGuests, "guest")} included`,
    });

  if (item.durationMinutes)
    meta.push({
      id: "duration",
      icon: "clock",
      label: duration(item.durationMinutes),
    });

  return (
    <CatalogDetail
      afterOverview={afterOverview}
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
      main={
        (hasInclusions || optional.length > 0 || exclusions.length > 0) && (
          <>
            {hasInclusions && (
              <Block
                id={`${id}inclusions`}
                title="What’s included"
                preview={preview}
              >
                <div className="catalog-package-cards">
                  {venues.map((venue) => (
                    <ListingCard
                      key={venue.id}
                      title={venue.name}
                      eyebrow={venues.length > 1 ? "Venue option" : "Venue"}
                      image={
                        venue.imageUrl ? catalogMediaSrc(venue.imageUrl) : null
                      }
                      metadata={
                        <>
                          {venue.location && venue.locationPin ? (
                            <VenueLocationSummary
                              location={{
                                address: venue.location,
                                pin: venue.locationPin,
                              }}
                            />
                          ) : (
                            venue.location
                          )}
                          {venue.maxGuests ? (
                            venue.location && venue.locationPin ? (
                              <span>Up to {venue.maxGuests} guests</span>
                            ) : (
                              `${venue.location ? " · " : ""}Up to ${venue.maxGuests} guests`
                            )
                          ) : null}
                        </>
                      }
                    />
                  ))}
                  {included.map(serviceCard)}
                </div>
                <ChecklistRows items={rows} />
                {notes.map((note, index) => (
                  <p className="catalog-detail-note" key={index}>
                    {note}
                  </p>
                ))}
              </Block>
            )}
            {optional.length > 0 && (
              <Block
                id={id + "optional-services"}
                title="Optional services"
                preview={preview}
              >
                <div className="catalog-package-cards">
                  {optional.map((row) => {
                    const selected = !!serviceQuantities[row.serviceId];

                    return (
                      <div
                        className="catalog-service-option"
                        key={row.serviceId}
                      >
                        {serviceCard(row)}
                        {showEstimator && "standalone" in row && (
                          <Button
                            icon={selected ? "trash" : "plus"}
                            variant="secondary"
                            disabled={
                              !selected &&
                              serviceExtras.length >= MAX_BOOKING_ADDON_SERVICES
                            }
                            aria-label={
                              (selected ? "Remove " : "Add ") + row.name
                            }
                            onClick={() =>
                              setServiceQuantities((current) => {
                                const next = { ...current };

                                if (selected) delete next[row.serviceId];
                                else next[row.serviceId] = {};

                                return next;
                              })
                            }
                          >
                            {selected ? "Remove" : "Add"}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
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
        )
      }
      aside={
        !showEstimator && selectableAddons.length
          ? () => (
              <Block
                id={id + "addons"}
                title="Optional add-ons"
                preview={preview}
              >
                <DetailRows
                  items={selectableAddons.map((addon) => ({
                    id: addon.id,
                    label: addon.label,
                    value: peso(addon.priceMinor) + " per " + addon.unit,
                  }))}
                />
              </Block>
            )
          : showEstimator
            ? (action) => (
                <PriceSummaryCard
                  title="Optional add-ons"
                  headingLevel={preview ? 3 : 2}
                  items={[
                    {
                      id: "base",
                      label: "Base price",
                      value: amountLabel(baseLine?.amountMinor),
                    },
                    ...serviceExtras.flatMap(({ row }) =>
                      row.addPriceMinor
                        ? [
                            {
                              id: row.serviceId,
                              label: row.name,
                              value: peso(row.addPriceMinor),
                            },
                          ]
                        : [],
                    ),
                    { id: "addons", label: "Add-ons", value: peso(extras) },
                  ]}
                  total={{
                    label: "Estimated total",
                    value: timeProblems.length
                      ? "Adjust service hours"
                      : totalLabel(estimate),
                  }}
                  action={action}
                >
                  <PriceSummaryRow
                    label="Expected guests"
                    hint={`Attendance · ${includedGuests} included`}
                  >
                    <Input
                      type="number"
                      min={1}
                      max={maxInquiryGuests}
                      aria-label="Expected guests"
                      value={attendance}
                      onChange={(event) =>
                        changeAttendance(event.currentTarget.value)
                      }
                    />
                  </PriceSummaryRow>
                  {guestCount === null && (
                    <p role="alert">Enter a positive whole guest count.</p>
                  )}
                  {guestCount !== null && guestCount < includedGuests && (
                    <p>
                      The full package price applies below the included guest
                      count.
                    </p>
                  )}
                  {venues.length > 0 && (
                    <fieldset className="estimate-venues">
                      <legend>Included venue</legend>
                      {venues.map((option) => (
                        <label key={option.id}>
                          <Input
                            type="radio"
                            name={`${id}-venue`}
                            checked={selectedVenue === option.id}
                            disabled={!fits(option)}
                            onKeyDown={(event) => {
                              if (event.key === " " && venueDefaulted && selectedVenue === option.id) {
                                event.preventDefault();

                                if (!event.repeat) setVenueDefaulted(false);
                              }
                            }}
                            onClick={() => {
                              if (venueDefaulted && selectedVenue === option.id)
                                setVenueDefaulted(false);
                            }}
                            onChange={() => {
                              setSelectedVenue(option.id);
                              setVenueDefaulted(false);
                              setVenueWarning("");
                            }}
                          />{" "}
                          {option.name} ·{" "}
                          {fits(option)
                            ? "Included"
                            : `Capacity ${option.maxGuests}; needs ${requiredGuests} guests`}
                        </label>
                      ))}
                      <label>
                        <Input
                          type="radio"
                          name={`${id}-venue`}
                          checked={selectedVenue === "none"}
                          onKeyDown={(event) => {
                            if (event.key === " " && venueDefaulted && selectedVenue === "none") {
                              event.preventDefault();

                              if (!event.repeat) setVenueDefaulted(false);
                            }
                          }}
                          onClick={() => {
                            if (venueDefaulted && selectedVenue === "none")
                              setVenueDefaulted(false);
                          }}
                          onChange={() => {
                            setSelectedVenue("none");
                            setVenueDefaulted(false);
                            setVenueWarning("");
                          }}
                        />{" "}
                        No venue · full package price applies
                      </label>
                    </fieldset>
                  )}
                  {venueWarning && <p role="status">{venueWarning}</p>}
                  {timeProblems.map(({ sourceId, message }) => (
                    <p role="alert" key={sourceId}>
                      {message}
                    </p>
                  ))}
                  {!selectedVenue && (
                    <p role="status">Choose an included venue or No venue.</p>
                  )}
                  {!!selectableAddons.length && <strong>{name}</strong>}
                  {selectableAddons.map((addon) => (
                    <PriceSummaryRow
                      key={addon.id}
                      label={addon.label}
                      hint={`${peso(addon.priceMinor)} per ${addon.unit === "guest" ? "Pax" : addon.unit === "hour" ? "Hour" : "Item"}${addon.unit === "guest" && guestCount && guestCount > includedGuests ? ` · ${guestCount - includedGuests} extra = ${peso((guestCount - includedGuests) * addon.priceMinor)}` : quantities[addon.id] ? ` · ${peso(quantities[addon.id] * addon.priceMinor)}` : ""}`}
                    >
                      <QuantityStepper
                        label={addon.label}
                        value={
                          addon.unit === "guest"
                            ? Math.max(
                                0,
                                (guestCount ?? includedGuests) - includedGuests,
                              )
                            : (quantities[addon.id] ?? 0)
                        }
                        max={
                          addon.unit === "guest"
                            ? Math.max(
                                0,
                                Math.min(
                                  9999,
                                  (selectedOption?.maxGuests ??
                                    maxInquiryGuests) - includedGuests,
                                  maxInquiryGuests - includedGuests,
                                ),
                              )
                            : 9999
                        }
                        onChange={(value) =>
                          addon.unit === "guest"
                            ? changeAttendance(String(includedGuests + value))
                            : setQuantities((current) => ({
                                ...current,
                                [addon.id]: value,
                              }))
                        }
                      />
                    </PriceSummaryRow>
                  ))}
                  {serviceExtras.map(({ row, terms, addons }) => {
                    const controls = [
                      ...(terms.allowExtraGuests && terms.includedPax != null
                        ? [
                            {
                              key: "unit:pax",
                              label: "Additional guests",
                              rate: terms.extraPaxRateMinor,
                              unit: "Pax",
                              allowance: terms.includedPax,
                            },
                          ]
                        : []),
                      ...(terms.allowExtraHours && terms.includedMinutes != null
                        ? [
                            {
                              key: "unit:hours",
                              label: "Additional hours",
                              rate: terms.extraHourRateMinor,
                              unit: "Hour",
                              allowance: terms.includedMinutes / 60,
                            },
                          ]
                        : []),
                      ...addons
                        .filter((addon) => addon.unit === "item")
                        .map((addon) => ({
                          key: `item:${addon.id}`,
                          label: addon.label,
                          rate: addon.priceMinor,
                          unit: "Item",
                          allowance: null,
                        })),
                    ];

                    return controls.length ? (
                      <div key={row.serviceId}>
                        <strong>{row.name}</strong>
                        {controls.map((control) => (
                          <PriceSummaryRow
                            key={control.key}
                            label={control.label}
                            hint={`${control.allowance == null ? "" : `${control.allowance} included · `}${amountLabel(control.rate)} per ${control.unit}${(serviceQuantities[row.serviceId]?.[control.key] ?? 0) ? ` · ${amountLabel(estimate?.lines.find((line) => line.source === "service" && line.sourceId === row.serviceId && (control.key === "unit:pax" ? line.part === "guests" : control.key === "unit:hours" ? line.part === "hours" : line.addonId === control.key.slice(5)))?.amountMinor)}` : ""}`}
                          >
                            <QuantityStepper
                              label={`${row.name}: ${control.label}`}
                              value={
                                serviceQuantities[row.serviceId]?.[
                                  control.key
                                ] ?? 0
                              }
                              max={
                                control.key === "unit:hours" &&
                                eventMinutes !== null
                                  ? Math.min(
                                      9999,
                                      Math.max(
                                        0,
                                        Math.floor(
                                          (eventMinutes -
                                            (terms.includedMinutes ?? 0)) /
                                            60,
                                        ),
                                      ),
                                    )
                                  : 9999
                              }
                              onChange={(value) =>
                                setServiceQuantities((current) => ({
                                  ...current,
                                  [row.serviceId]: {
                                    ...current[row.serviceId],
                                    [control.key]: value,
                                  },
                                }))
                              }
                            />
                          </PriceSummaryRow>
                        ))}
                      </div>
                    ) : null;
                  })}
                </PriceSummaryCard>
              )
            : undefined
      }
      preview={preview}
      estimateChoices={
        guestCount !== null && selectedVenue && !timeProblems.length
          ? estimateChoices
          : undefined
      }
      bookingAction={bookingAction}
      organizerName={organizerName}
    />
  );
}

const sentence = (value: string) => {
  const words = value.replaceAll("_", " ");

  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function ServiceDetail({
  item,
  showEstimator = true,
  preview = false,
  bookingAction,
  organizerName,
}: DetailProps & {
  item: ServiceContent & { id?: string; imageUrl?: string | null };
}) {
  const id = useId();
  const [guestCount, setGuestCount] = useState<number | null>(null);
  const [hourCount, setHourCount] = useState<number | null>(null);
  const [expectedGuests, setExpectedGuests] = useState(1);
  const [itemQuantities, setItemQuantities] = useState<Record<string, number>>(
    {},
  );
  const { addons = [], contents } = item as ServiceContent & {
    addons?: PackageAddon[];
    contents?: PackageContents;
  };

  const itemAddons = addons.filter((addon) => addon.unit === "item");

  const addonQuantities = itemAddons.flatMap(({ id: addonId }) =>
    itemQuantities[addonId]
      ? [{ addonId, quantity: itemQuantities[addonId] }]
      : [],
  );

  const name = item.name || "Untitled service";

  const flat =
    item.pricingMode == null && item.basePriceMinor == null && item.pricing
      ? { ...item, ...item.pricing }
      : item;
  const terms = serviceTerms(flat);
  const mode = terms.pricingMode;
  const rateUnit = flat.rateUnit ?? null;
  const base = terms.basePriceMinor;
  const { extraPaxRateMinor, extraHourRateMinor } = terms;
  const includedPax = mode === "base_excess" ? terms.includedPax : null;
  const includedMinutes = mode === "base_excess" ? terms.includedMinutes : null;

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
            ? `for ${included.join(" and ")}`
            : "base price";

  const asksGuests = chargesPerGuest(terms);
  const asksHours =
    (mode === "rate" && rateUnit === "hour") ||
    (mode === "base_excess" && includedMinutes != null);
  const maxGuests = 9999;
  const maxHours = 999;
  const minHours = 1;
  const minGuests = 1;
  const guests =
    guestCount ?? Math.min(maxGuests, includedPax ?? expectedGuests);
  const hours =
    hourCount ?? Math.min(maxHours, Math.max(1, (includedMinutes ?? 60) / 60));
  const estimateChoices: StorefrontEstimateChoices = {
    collection: "services",
    guestCount: expectedGuests,
    addonQuantities,
    requestedPax: asksGuests ? guests : undefined,
    requestedHours: asksHours ? hours : undefined,
  };
  const estimate = catalogEstimate({
    guestCount: expectedGuests,
    services: [
      {
        ...terms,
        id: item.id ?? id,
        name,
        requestedPax: estimateChoices.requestedPax,
        requestedHours: estimateChoices.requestedHours,
        addons,
        addonQuantities,
      },
    ],
  });

  const formula = estimate?.lines
    .map((line) =>
      line.part === "base" && mode === "base_excess"
        ? `${amountLabel(line.amountMinor)} base`
        : `${count(line.quantity, line.part === "item" ? "item" : line.part === "hours" ? "extra hour" : line.part === "guests" ? "extra guest" : rateUnit === "hour" ? "hour" : "guest")} × ${amountLabel(line.unitRateMinor)}`,
    )
    .join(" + ");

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

  const meta: MetaInlineItem[] = [];

  if (availability)
    meta.push({ id: "available", icon: "users", label: availability });

  if (item.minimumLeadDays)
    meta.push({
      id: "lead",
      icon: "calendar",
      label: `${count(item.minimumLeadDays, "day")}${item.minimumLeadDays === 1 ? "’s" : "’"} notice`,
    });

  const hasDetails = rows.length > 0;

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
      main={
        <>
          {hasDetails && (
            <Block
              id={`${id}details`}
              title="Service details"
              preview={preview}
            >
              <DetailRows items={rows} />
            </Block>
          )}
          {!!contents?.inclusions.length && (
            <Block
              id={`${id}inclusions`}
              title="What's included"
              preview={preview}
            >
              {contents.inclusions.map((entry, index) =>
                entry.type === "note" ? (
                  <p className="catalog-detail-note" key={index}>
                    {entry.text}
                  </p>
                ) : (
                  <ChecklistRows
                    key={index}
                    items={[
                      {
                        id: String(index),
                        title: entry.name,
                        detail: count(
                          entry.quantity,
                          INCLUSION_UNITS[entry.unit],
                        ),
                      },
                    ]}
                  />
                ),
              )}
            </Block>
          )}
          {!!contents?.exclusions.length && (
            <Block
              id={`${id}exclusions`}
              title="What's excluded"
              preview={preview}
            >
              <ChecklistRows
                tone="excluded"
                variant="inline"
                items={contents.exclusions.map((title, index) => ({
                  id: String(index),
                  title,
                }))}
              />
            </Block>
          )}
        </>
      }
      aside={
        showEstimator
          ? (action) => (
              <PriceSummaryCard
                title="Estimate your total"
                headingLevel={preview ? 3 : 2}
                note={formula}
                total={{
                  label: "Estimated total",
                  value: totalLabel(estimate),
                }}
                action={action}
              >
                <PriceSummaryRow
                  label="Expected guests"
                  hint="Attendance for your event"
                >
                  <QuantityStepper
                    label="Expected guests"
                    value={expectedGuests}
                    min={1}
                    max={maxGuests}
                    onChange={setExpectedGuests}
                  />
                </PriceSummaryRow>
                {asksGuests && (
                  <PriceSummaryRow label="Service guests">
                    <QuantityStepper
                      label="Service guests"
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
                      min={minHours}
                      max={maxHours}
                      step={0.5}
                      onChange={setHourCount}
                    />
                  </PriceSummaryRow>
                )}
                {itemAddons.map((addon) => (
                  <PriceSummaryRow
                    key={addon.id}
                    label={addon.label}
                    hint={`${amountLabel(addon.priceMinor)} per item${itemQuantities[addon.id] ? ` · ${amountLabel(estimate?.lines.find((line) => line.source === "service" && line.addonId === addon.id)?.amountMinor)}` : ""}`}
                  >
                    <QuantityStepper
                      label={`${name}: ${addon.label}`}
                      value={itemQuantities[addon.id] ?? 0}
                      max={9999}
                      onChange={(quantity) =>
                        setItemQuantities((current) => ({
                          ...current,
                          [addon.id]: quantity,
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
      estimateChoices={estimateChoices}
      bookingAction={bookingAction}
      organizerName={organizerName}
    />
  );
}

export function VenueDetail({
  item,
  showEstimator = true,
  showMapRecenter = true,
  preview = false,
  bookingAction,
  organizerName,
}: DetailProps & { item: VenueContent; showMapRecenter?: boolean }) {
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
  const address = item.location?.trim();
  const hasDetails = !!address || access.length > 0 || rules.length > 0;
  const includedMinutes = item.includedMinutes ?? null;
  const venueMinutes =
    includedMinutes === null ? undefined : includedMinutes + extraHours * 60;
  const estimateChoices: StorefrontEstimateChoices = {
    collection: "venues",
    venueMinutes,
  };
  const estimate = catalogEstimate({
    guestCount: null,
    venue: {
      id: item.id ?? id,
      name,
      priceMinor: base,
      overtimeRateMinor: overtime,
      excessMinutes: venueExcessMinutes(venueMinutes, includedMinutes),
    },
  });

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
      main={
        hasDetails && (
          <div className="catalog-detail-stack">
            {address && (
              <Block id={`${id}location`} title="Location" preview={preview}>
                <p className="catalog-detail-location">
                  <Icon name="location" size={18} />
                  {address}
                </p>
                {item.locationPin && (
                  <VenueMap
                    pin={item.locationPin}
                    showRecenter={showMapRecenter}
                  />
                )}
              </Block>
            )}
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
        showEstimator && includedMinutes !== null
          ? (action) => (
              <PriceSummaryCard
                title="Estimate your total"
                headingLevel={preview ? 3 : 2}
                note={`${amountLabel(base)} + ${extraHours} × ${amountLabel(overtime)} overtime`}
                total={{
                  label: "Estimated total",
                  value: totalLabel(estimate),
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
      estimateChoices={estimateChoices}
      bookingAction={bookingAction}
      organizerName={organizerName}
    />
  );
}
