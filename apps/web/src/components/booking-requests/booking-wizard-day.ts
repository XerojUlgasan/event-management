import {
  packageServiceRequestProblems,
  resolvePackageServiceTerms,
} from "@event-management/contracts/catalog-service-terms";
import {
  chargesPerGuest,
  includesService,
  normalizeCustomerDay,
  packageAddonsError,
  packageEventMinutes,
  venueExcessMinutes,
  type DayPackage,
} from "@event-management/contracts/booking-day-choices";
import {
  priceBookingDay,
  type PricedService,
} from "@event-management/contracts/booking-day-price";
import type { PackageAddon } from "@event-management/contracts/catalog-service-terms";
import { packageAddonChoicesSchema } from "@event-management/contracts/booking-draft";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_VENUE_MINUTES,
} from "@event-management/contracts/limits/booking-requests";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import {
  inquirySelectionErrors,
  inquiryListingChoice,
  type InquirySelection,
  newInquiryDay,
  maxInquiryGuests,
  type InquiryCollection,
  type InquiryDay,
  type InquiryDraft,
  type InquirySelections,
} from "../../lib/services/salikha/storefront-intent";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";

export const venueChangeMessage =
  "The organizer will review the price for your venue change.";

export const findListing = (
  items: readonly StorefrontListing[],
  collection: InquiryCollection,
  id?: string | null,
) => items.find((item) => item.collection === collection && item.id === id);

export const moneyLabel = (minor: number | null) =>
  minor === null ? "Price on request" : formatQuotationMoney(minor);

export const hoursLabel = (minutes: number) =>
  `${new Intl.NumberFormat("en-PH", { maximumFractionDigits: 2 }).format(minutes / 60)} ${minutes === 60 ? "hour" : "hours"}`;

const priceMinor = ({ pricePesos }: StorefrontListing) =>
  pricePesos == null ? null : pricePesos * 100;

const positiveNumber = (value: string | undefined, max: number) => {
  const number = Number(value);

  return Number.isFinite(number) && number > 0 && number <= max ? number : null;
};

export function packageTerms(item: StorefrontListing): DayPackage {
  return {
    includedGuests: item.maxGuests ?? 0,
    durationMinutes: item.durationMinutes ?? null,
    addons: item.packageAddons ?? [],
    venueId: item.packageVenueId ?? null,
    venueIds: item.packageVenueIds,
    includedServiceIds:
      item.packageServices
        ?.filter((row) => (row.addPriceMinor ?? 0) === 0)
        .map((row) => row.serviceId) ??
      item.includedServiceIds ??
      [],
  };
}

export function serviceTerms(item: StorefrontListing): PricedService {
  return {
    id: item.id,
    name: item.name,
    pricingMode: item.pricing?.pricingMode ?? item.pricingMode ?? "fixed",
    basePriceMinor: item.pricing?.basePriceMinor ?? null,
    rateUnit: item.pricing?.rateUnit ?? item.rateUnit,
    includedPax: item.pricing?.includedPax ?? null,
    includedMinutes: item.pricing?.includedMinutes ?? null,
    extraPaxRateMinor: item.pricing?.extraPaxRateMinor ?? null,
    extraHourRateMinor: item.pricing?.extraHourRateMinor ?? null,
  };
}

export function selectedServices(
  selections: InquirySelections,
  items: readonly StorefrontListing[],
  pkg: DayPackage | null,
): InquirySelections["services"] {
  return [
    ...(pkg?.includedServiceIds ?? []).flatMap((id) => {
      // Editing a bundled service should keep it in the package's display order.
      const edited = selections.services.find((service) => service.id === id);

      if (edited) return [edited];

      const item = items.find(
        (candidate) =>
          candidate.id === id && candidate.collection === "services",
      );

      const row = items
        .flatMap((candidate) => candidate.packageServices ?? [])
        .find((candidate) => candidate.serviceId === id);

      return item || row ? [{ id, name: item?.name ?? row!.name }] : [];
    }),
    ...selections.services.filter(({ id }) => !includesService(pkg, id)),
  ];
}

function selectedListing(
  items: readonly StorefrontListing[],
  collection: InquiryCollection,
  selection?: InquirySelection,
) {
  const current = findListing(items, collection, selection?.id);
  const saved = selection?.listing;

  return saved?.collection === collection
    ? {
        ...current,
        ...saved,
        imageUrl: current?.imageUrl,
        serviceAddons: (
          current as
            (StorefrontListing & { serviceAddons?: PackageAddon[] }) | undefined
        )?.serviceAddons,
      }
    : current;
}

export function bookingWizardDay(
  day: InquiryDay,
  items: readonly StorefrontListing[],
) {
  const { selections } = day;
  const packageItem = selectedListing(items, "packages", selections.package);
  const pkg = packageItem ? packageTerms(packageItem) : null;
  const venueItem = selectedListing(items, "venues", selections.venue);
  const venue = venueItem
    ? { id: venueItem.id, includedMinutes: venueItem.includedMinutes ?? null }
    : null;
  const serviceEntries: InquirySelections["services"] = selectedServices(
    selections,
    items,
    pkg,
  );

  const services = serviceEntries.flatMap((entry) => {
    const row = packageItem?.packageServices?.find(
      (service) => service.serviceId === entry.id,
    );

    const item =
      selectedListing(items, "services", entry) ??
      (row
        ? {
            id: row.serviceId,
            name: row.name,
            slug: row.slug,
            collection: "services" as const,
            imageUrl: row.imageUrl,
            pricing: row.standalone,
          }
        : undefined);

    if (!item) return [];

    const terms = row
      ? {
          ...serviceTerms(item),
          ...row.standalone,
          ...resolvePackageServiceTerms(row.standalone, row),
          packageTerms: resolvePackageServiceTerms(row.standalone, row),
          id: row.serviceId,
          name: row.name,
        }
      : serviceTerms(item);

    const addons =
      row?.addons ??
      ("serviceAddons" in item ? item.serviceAddons : undefined) ??
      [];

    return [{ item, entry, terms, packageRow: row, addons }];
  });

  const venueHours = positiveNumber(
    selections.venueHours,
    MAX_VENUE_MINUTES / 60,
  );
  const venueMinutes = venueHours === null ? null : Math.round(venueHours * 60);
  const parsedAddons = packageAddonChoicesSchema.safeParse(
    selections.packageAddons ?? [],
  );

  const eventMinutes = pkg
    ? packageEventMinutes(pkg, parsedAddons.data ?? [])
    : null;

  const baseNormalized = normalizeCustomerDay(
    {
      startsAt:
        day.startsAt && Number.isFinite(Date.parse(day.startsAt))
          ? day.startsAt
          : null,
      guestCount: /^\d+$/.test(day.guestCount)
        ? positiveNumber(day.guestCount, maxInquiryGuests)
        : null,
      packageAddons: parsedAddons.data ?? [],
      venueId: selections.venue?.id ?? null,
      venueMinutes: venueMinutes || null,
      services: services.map(({ entry, terms, packageRow }) => ({
        serviceId: entry.id,
        requestedPax: /^\d+$/.test(entry.requestedPax ?? "")
          ? (positiveNumber(entry.requestedPax, maxInquiryGuests) ?? undefined)
          : packageRow
            ? (terms.includedPax ?? undefined)
            : chargesPerGuest(terms) && /^\d+$/.test(day.guestCount)
              ? (positiveNumber(day.guestCount, maxInquiryGuests) ?? undefined)
              : undefined,
        requestedHours:
          positiveNumber(entry.requestedHours, MAX_BOOKING_ADDON_HOURS) ??
          (!packageRow || terms.includedMinutes == null
            ? null
            : Math.min(terms.includedMinutes, eventMinutes ?? Infinity) / 60),
      })),
    },
    { package: pkg, venue, services: services.map(({ terms }) => terms) },
  );

  const normalized = {
    ...baseNormalized,
    guestCount: /^\d+$/.test(day.guestCount)
      ? positiveNumber(day.guestCount, maxInquiryGuests)
      : null,
    venueId: selections.venue?.id ?? null,
  };

  const excessMinutes =
    venue && normalized.venueId
      ? venueExcessMinutes(normalized.venueMinutes, venue.includedMinutes)
      : 0;

  let estimate: ReturnType<typeof priceBookingDay> | undefined;

  try {
    estimate = priceBookingDay({
      guestCount: normalized.guestCount,
      package:
        packageItem && pkg
          ? {
              ...pkg,
              id: packageItem.id,
              name: packageItem.name,
              priceMinor: priceMinor(packageItem),
            }
          : null,
      packageAddons: normalized.packageAddons,
      venue:
        venueItem && normalized.venueId && selections.venueKind !== "included"
          ? {
              id: venueItem.id,
              name: venueItem.name,
              priceMinor: priceMinor(venueItem),
              overtimeRateMinor: venueItem.overtimeRateMinor ?? null,
              excessMinutes,
            }
          : null,
      services: services.map(({ terms, addons, entry }, index) => ({
        ...terms,
        addons,
        addonQuantities: entry.addonQuantities ?? [],
        requestedPax: normalized.services[index]?.requestedPax ?? null,
        requestedHours: normalized.services[index]?.requestedHours ?? null,
      })),
    });
  } catch (cause) {
    if (!(cause instanceof RangeError)) throw cause;
  }

  const selectionError = Object.values(inquirySelectionErrors(selections))[0];

  const invalidServiceItems = services.find(({ entry, addons }) =>
    (entry.addonQuantities ?? []).some(
      ({ addonId }) =>
        !addons.some((addon) => addon.id === addonId && addon.unit === "item"),
    ),
  );

  const belowBase = services.find(
    ({ entry, terms, packageRow }) =>
      Boolean(packageRow) &&
      ((chargesPerGuest(terms) &&
        entry.requestedPax &&
        Number(entry.requestedPax) < (terms.includedPax ?? 0)) ||
        (entry.requestedHours &&
          Number(entry.requestedHours) < (terms.includedMinutes ?? 0) / 60)),
  );

  const serviceProblem = estimate?.problems.find(
    ({ source }) => source === "service",
  );

  let error =
    selectionError ||
    (invalidServiceItems
      ? `${invalidServiceItems.item.name}: remove unavailable add-ons.`
      : "") ||
    (!day.guestCount ? "Enter expected guests for this day." : "") ||
    (day.guestCount && !/^\d+$/.test(day.guestCount)
      ? "Enter a whole guest count."
      : "") ||
    (day.guestCount &&
    (Number(day.guestCount) <= 0 || Number(day.guestCount) > maxInquiryGuests)
      ? "Enter a valid guest count."
      : "") ||
    (selections.package && !packageItem
      ? "Choose an available package."
      : "") ||
    (selections.venue && !venueItem && normalized.venueId
      ? "Choose an available venue."
      : "") ||
    (packageItem &&
    (pkg?.venueId ||
      (packageItem as typeof packageItem & { packageVenueIds?: string[] })
        .packageVenueIds?.length) &&
    !selections.venueKind
      ? "Choose a venue or No venue."
      : "") ||
    (venueItem?.maxGuests != null &&
    venueItem.maxGuests <
      Math.max(normalized.guestCount ?? 0, pkg?.includedGuests ?? 0)
      ? "Choose a venue that fits the expected guests, or No venue."
      : "") ||
    (selections.chooseVenue && pkg?.venueId && !selections.venue
      ? "Choose a venue, or use the package’s venue."
      : "") ||
    (!parsedAddons.success
      ? "Enter valid whole package add-on quantities."
      : "") ||
    packageAddonsError(normalized.packageAddons, pkg?.addons ?? []) ||
    (normalized.venueId &&
    venue?.includedMinutes != null &&
    selections.venueHours !== undefined &&
    !venueMinutes
      ? "Enter valid hours at this venue."
      : "") ||
    (serviceEntries.length > MAX_BOOKING_ADDON_SERVICES ||
    services.length !== serviceEntries.length
      ? "Choose valid, available services."
      : "");

  if (!error && belowBase)
    error = `${belowBase.item.name}: use at least the included guests and hours.`;

  if (!error) {
    for (const service of services) {
      if (!service.packageRow) continue;

      const request = normalized.services.find(
        ({ serviceId }) => serviceId === service.item.id,
      );

      const problem = packageServiceRequestProblems(
        resolvePackageServiceTerms(
          service.packageRow.standalone,
          service.packageRow,
        ),
        request ?? {},
      )[0];

      if (problem) {
        error = `${service.item.name}: ${problem}`;
        break;
      }
    }
  }

  if (!error && serviceProblem) error = serviceProblem.message;

  if (!error && (!estimate || estimate.problems.length))
    error =
      estimate?.problems[0]?.message ??
      "This estimate is outside the supported range.";

  return {
    pkg,
    packageItem,
    venueItem,

    normalized,
    services,
    serviceEntries,
    estimate,
    error,
  };
}

export type BookingWizardDay = ReturnType<typeof bookingWizardDay>;

export function inquiryChoicesAreShared({ applyToAll, days }: InquiryDraft) {
  const first = days[0];

  return (
    applyToAll ??
    days.every(
      (day) =>
        day.guestCount === first.guestCount &&
        JSON.stringify(day.selections) === JSON.stringify(first.selections),
    )
  );
}

export function chooseInquiryPackage(
  day: InquiryDay,
  item: StorefrontListing | null,
  { pkg }: Pick<BookingWizardDay, "pkg" | "normalized">,
  items: readonly StorefrontListing[] = [],
): InquiryDay {
  if (item?.id === day.selections.package?.id) return day;

  const nextPackage = item ? packageTerms(item) : null;
  const previousItem = selectedListing(
    items,
    "packages",
    day.selections.package,
  );
  const ids =
    item?.packageVenueIds ??
    (item?.packageVenueId ? [item.packageVenueId] : []);
  const required = Math.max(Number(day.guestCount) || 0, item?.maxGuests ?? 0);

  const options = items.filter(
    (venue) =>
      venue.collection === "venues" &&
      ids.includes(venue.id) &&
      venue.maxGuests != null &&
      venue.maxGuests >= required,
  );

  const selectedVenue = day.selections.venue;
  const keepCatalog =
    Boolean(selectedVenue) &&
    !day.selections.venueDefaulted &&
    (day.selections.venueKind === "included" ||
      day.selections.venueKind === "separate");
  const catalogKind =
    selectedVenue && ids.includes(selectedVenue.id) ? "included" : "separate";
  const keepNone =
    day.selections.venueKind === "none" && !day.selections.venueDefaulted;
  const keepPrivate =
    day.selections.venueKind === "customer_provided" ||
    day.selections.venueKind === "help_requested";
  const onlyOption = options.length === 1 ? options[0] : undefined;

  return {
    ...day,
    endsAt: undefined,
    selections: {
      ...day.selections,
      package: item ? inquiryListingChoice(item) : undefined,
      packageAddons: undefined,
      services: day.selections.services.filter(
        ({ id }) =>
          !item?.packageServices?.some(
            (row) => row.serviceId === id && (row.addPriceMinor ?? 0) > 0,
          ) &&
          ((!includesService(pkg, id) &&
            !previousItem?.packageServices?.some(
              (row) => row.serviceId === id,
            )) ||
            includesService(nextPackage, id)),
      ),
      chooseVenue: keepCatalog && catalogKind === "separate",
      venueDefaulted:
        !keepPrivate && !keepNone && !keepCatalog &&
        Boolean(onlyOption || (item && !options.length))
          ? true
          : undefined,
      venueKind: keepPrivate
        ? day.selections.venueKind
        : keepNone
          ? "none"
          : keepCatalog
            ? catalogKind
            : onlyOption
              ? "included"
              : item && !options.length
                ? "none"
                : undefined,
      customerVenue: keepPrivate ? day.selections.customerVenue : undefined,
      venue:
        keepPrivate || keepNone
          ? undefined
          : keepCatalog
            ? selectedVenue
            : onlyOption
              ? inquiryListingChoice(onlyOption)
              : undefined,
      venueHours:
        keepCatalog && catalogKind === "separate"
          ? day.selections.venueHours
          : undefined,
    },
  };
}

function itemAddons(day: InquiryDay, items: readonly StorefrontListing[]) {
  const pkg = selectedListing(items, "packages", day.selections.package);

  return (day.selections.packageAddons ?? []).filter(({ addonId }) =>
    pkg?.packageAddons?.some(
      ({ id, unit }) => id === addonId && unit === "item",
    ),
  );
}

export function copyInquiryDay(
  previous: InquiryDay,
  items: readonly StorefrontListing[],
): InquiryDay {
  const itemsToSkip = itemAddons(previous, items);

  return {
    ...newInquiryDay(),
    guestCount: previous.guestCount,
    selections: {
      ...previous.selections,
      packageAddons: previous.selections.packageAddons?.filter(
        (addon) => !itemsToSkip.includes(addon),
      ),
      services: previous.selections.services.map((entry) => ({
        ...entry,
        notes: undefined,
        addonQuantities: undefined,
      })),
    },
  };
}

export function shareInquiryDay(
  first: InquiryDay,
  other: InquiryDay,
  items: readonly StorefrontListing[],
  keepDayItems = true,
): InquiryDay {
  const firstItems = itemAddons(first, items);
  const samePackage =
    other.selections.package?.id === first.selections.package?.id;

  return {
    ...other,
    guestCount: first.guestCount,
    endsAt: undefined,
    selections: {
      ...first.selections,
      services: first.selections.services.map((entry) => ({
        ...entry,
        addonQuantities: keepDayItems
          ? other.selections.services.find((saved) => saved.id === entry.id)
              ?.addonQuantities
          : undefined,
      })),
      packageAddons: [
        ...(first.selections.packageAddons ?? []).filter(
          (addon) => !firstItems.includes(addon),
        ),
        ...(keepDayItems && samePackage ? itemAddons(other, items) : []),
      ],
    },
  };
}
