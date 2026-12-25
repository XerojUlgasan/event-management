import type { ServiceContent } from "@event-management/contracts/catalog";
import type {
  OrganizerCatalog,
  OrganizerCatalogCollection,
  OrganizerCatalogItem,
} from "@event-management/contracts/organizer-catalog";
import { centavosToPesos, priceLabel } from "../formatting/money";

type FlatTerms = Partial<
  Pick<
    ServiceContent,
    | "rateUnit"
    | "basePriceMinor"
    | "includedPax"
    | "includedMinutes"
    | "extraPaxRateMinor"
    | "extraHourRateMinor"
  >
> & { pricingMode?: OrganizerCatalogItem["pricingMode"] };

/** Listings nest terms in `pricing`; service and chat responses carry them flat. */
type ServiceListing = FlatTerms &
  Partial<Pick<OrganizerCatalogItem, "pricing">>;

function structuredTerms(item: ServiceListing) {
  if (item.pricing) return item.pricing;

  const { pricingMode, basePriceMinor } = item;

  // An unpriced row stores zero, which the terms schema rejects.
  return pricingMode && basePriceMinor
    ? { ...item, pricingMode, basePriceMinor }
    : undefined;
}

const pesos = (amountMinor: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: amountMinor % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(centavosToPesos(amountMinor));

const amount = (value: number, unit: string) =>
  `${value} ${unit}${value === 1 ? "" : "s"}`;

export function serviceListingLabels(item: ServiceListing): {
  price: string;
  excess: string | null;
} {
  const terms = structuredTerms(item);

  if (!terms) return { price: "Price on request", excess: null };

  const price = pesos(terms.basePriceMinor);

  if (terms.pricingMode === "fixed")
    return { price: `${price} per booking`, excess: null };

  if (terms.pricingMode === "rate")
    return {
      price: `${price} / ${terms.rateUnit === "hour" ? "hour" : "pax"}`,
      excess: null,
    };

  const included = [
    terms.includedPax != null && amount(terms.includedPax, "guest"),
    terms.includedMinutes != null && amount(terms.includedMinutes / 60, "hour"),
  ].filter(Boolean);

  if (!included.length)
    // An excess hour rate equal to the base means the service is hourly.
    return {
      price:
        terms.extraHourRateMinor === terms.basePriceMinor
          ? `${price} / hour`
          : price,
      excess: null,
    };

  const excess = [
    terms.extraPaxRateMinor != null &&
      `${pesos(terms.extraPaxRateMinor)} / extra guest`,
    terms.extraHourRateMinor != null &&
      `${pesos(terms.extraHourRateMinor)} / additional hour`,
  ].filter(Boolean);

  return {
    price: `${price} for ${included.join(" or ")}`,
    excess: excess.join(" · ") || null,
  };
}

export function organizerListingPrice(
  item: Pick<OrganizerCatalogItem, "collection"> &
    Partial<Pick<OrganizerCatalogItem, "pricing" | "pricePesos">>,
) {
  if (
    (item.collection === "packages" || item.collection === "venues") &&
    item.pricePesos != null
  )
    return priceLabel({ amountMinor: 100 * item.pricePesos });

  if (item.collection === "services") return serviceListingLabels(item).price;

  return undefined;
}

export const capacityLabel = (maxGuests: number | null) =>
  maxGuests === null ? undefined : `Up to ${maxGuests} guests`;

export type DiscoveryListing = {
  organizer: OrganizerCatalog["organizer"];
  listing: OrganizerCatalogItem;
};

export function discoveryListings(
  catalogs: OrganizerCatalog[],
  collection: OrganizerCatalogCollection,
): DiscoveryListing[] {
  return catalogs
    .flatMap(({ organizer, items }) =>
      items
        .filter((listing) => listing.collection === collection)
        .map((listing, position) => ({ organizer, listing, position })),
    )
    .sort((a, b) => a.position - b.position);
}
