import type {
  OrganizerCatalog,
  OrganizerCatalogItem as Item,
} from "@event-management/contracts/organizer-catalog";
import { priceBookingDay } from "@event-management/contracts/booking-day-price";
import { formatQuotationMoney as money } from "../formatting/money";
import {
  capacityLabel,
  discoveryListings,
  serviceListingLabels,
} from "./organizer-catalog";

export type Product = { catalog: OrganizerCatalog; listing: Item };

export type Setup = Product & { links: Product[] };

export type Filters = {
  query: string;
  event: string;
  guests: number;
  budget: number;
};

export const emptyFilters: Filters = {
  query: "",
  event: "",
  guests: 0,
  budget: 0,
};

export const keyOf = ({ catalog, listing }: Product) =>
  [catalog.organizer.id, listing.collection, listing.id].join(":");

export const listingName = (item: Pick<Item, "name">) =>
  item.name.replace(/^.{1,50} Collection:\s+(?=\S)/u, "");

export const listingType = (item: Item) =>
  item.collection === "packages"
    ? "Package"
    : item.collection === "services"
      ? "Service"
      : "Venue";

export function setupsFor(catalogs: OrganizerCatalog[]): Setup[] {
  const byId = new Map(catalogs.map((c) => [c.organizer.id, c]));

  return discoveryListings(catalogs, "showcases")
    .map(({ organizer, listing }) => {
      const catalog = byId.get(organizer.id)!;

      const links = (listing.listingLinks ?? []).flatMap((link) => {
        const product = catalog.items.find(
          (i) => i.collection === link.collection && i.id === link.id,
        );

        return product ? [{ catalog, listing: product }] : [];
      });

      return { catalog, listing, links };
    })
    .sort((a, b) => Number(!!b.links.length) - Number(!!a.links.length));
}

export function offerFor({ listing: item, catalog }: Product, guests: number) {
  const venueIds =
    item.packageVenueIds ?? (item.packageVenueId ? [item.packageVenueId] : []);

  const venue = catalog.items.find(
    (v) =>
      v.collection === "venues" &&
      venueIds.includes(v.id) &&
      v.maxGuests != null &&
      v.maxGuests >= Math.max(guests, item.maxGuests ?? 0),
  );

  const location =
    item.location ||
    venue?.location ||
    catalog.organizer.profile?.location ||
    "";
  const minutes =
    item.durationMinutes ||
    item.includedMinutes ||
    item.pricing?.includedMinutes;
  const duration = minutes
    ? minutes % 30
      ? minutes + " minutes"
      : minutes / 60 + (minutes === 60 ? " hour" : " hours")
    : "";

  const included = [
    ...new Set([
      ...(item.packageServices ?? []).map((s) => listingName(s)),
      ...(item.contents?.inclusions ?? []).flatMap((i) =>
        i.type === "item" ? [i.name] : [],
      ),
    ]),
  ];

  const service =
    item.collection === "services" ? serviceListingLabels(item) : null;
  const packageGuests = item.maxGuests ?? 0;
  let minor =
    item.pricePesos != null
      ? item.pricePesos * 100
      : (item.pricing?.basePriceMinor ?? null);
  let capacity = capacityLabel(item.maxGuests, item.collection);
  let fits = true;
  let extra = "";

  if (guests && item.collection === "venues")
    fits = item.maxGuests != null && item.maxGuests >= guests;

  if (guests && item.collection === "packages" && guests > packageGuests) {
    const rate = item.packageAddons?.find((a) => a.unit === "guest");

    fits = !!rate && guests - packageGuests <= 9999 && minor != null;

    if (
      rate &&
      minor != null &&
      !Number.isSafeInteger(minor + (guests - packageGuests) * rate.priceMinor)
    )
      fits = false;

    if (fits && rate && minor != null) {
      const estimate = priceBookingDay({
        guestCount: guests,
        package: {
          id: item.id,
          name: item.name,
          priceMinor: minor,
          includedGuests: packageGuests,
          durationMinutes: item.durationMinutes ?? null,
          addons: item.packageAddons ?? [],
          venueIds,
          includedServiceIds: item.includedServiceIds ?? [],
        },
        packageAddons: [],
        venue: null,
        services: [],
      });
      fits = estimate.complete && !estimate.problems.length;

      if (fits) {
        extra =
          money(minor) +
          " + " +
          (guests - packageGuests) +
          " × " +
          money(rate.priceMinor);
        minor = estimate.totalMinor;
        capacity = guests + " guests";
      }
    }
  }

  if (venueIds.length && !venue) capacity += " · No included venue fits";

  const price =
    service?.price ?? (minor == null ? "Price on request" : money(minor));
  const highlights = included.length
    ? included.slice(0, 2).join(" · ")
    : service?.excess || duration || item.description;

  return {
    duration,
    location,
    minor,
    price,
    extra,
    capacity,
    included,
    highlights,
    fits,
  };
}

export type Offer = Product & ReturnType<typeof offerFor>;

export const offer = (product: Product, guests: number): Offer => ({
  ...product,
  ...offerFor(product, guests),
});

export function matches(product: Offer, filters: Filters) {
  const { listing, catalog, location, included, minor, fits } = product;
  const searchable = [
    listing.name,
    listing.description,
    listing.eventType,
    location,
    catalog.organizer.name,
    catalog.organizer.profile?.location,
    ...included,
  ]
    .join(" ")
    .toLowerCase();

  return (
    fits &&
    (!filters.event || filters.event === listing.eventType) &&
    (!filters.budget || (minor != null && minor <= filters.budget * 100)) &&
    filters.query
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .every((word) => searchable.includes(word))
  );
}

// Round-robin by organizer, preferring a different event in each position.
// Preserve every listing, including similarly named offers from different teams.
export function discoveryOrder(rows: Offer[]) {
  const groups = new Map<string, Offer[]>();

  for (const row of rows) {
    const key = row.catalog.organizer.id;

    if (!groups.has(key)) groups.set(key, []);

    groups.get(key)!.push(row);
  }

  const result: Offer[] = [];
  const events = new Set<string>();
  const names = new Set<string>();

  const eventCount = new Set(
    rows.map((r) => r.listing.eventType).filter(Boolean),
  ).size;

  while (result.length < rows.length) {
    for (const group of groups.values()) {
      if (!group.length) continue;

      if (events.size === eventCount) events.clear();

      const fresh = (row: Offer) => !names.has(listingName(row.listing));

      let index = group.findIndex(
        (r) =>
          fresh(r) && r.listing.eventType && !events.has(r.listing.eventType),
      );

      if (index === -1) index = group.findIndex(fresh);

      const [row] = group.splice(Math.max(0, index), 1);

      if (row.listing.eventType) events.add(row.listing.eventType);

      names.add(listingName(row.listing));
      result.push(row);
    }
  }

  return result;
}
