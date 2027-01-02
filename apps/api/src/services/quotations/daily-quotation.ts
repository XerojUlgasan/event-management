import { createHash, randomUUID } from "node:crypto";
import { pesosToCentavos } from "@event-management/contracts/money";
import {
  quotationDraftSchema,
  quotationExtraAmountMatches,
  type QuotationItemInput,
  type SaveQuotationDraftInput,
} from "@event-management/contracts/quotations";
import {
  packageAddonsSchema,
  type ServiceRateUnit,
} from "@event-management/contracts/catalog-service-terms";
import { packageAddonChoicesSchema } from "@event-management/contracts/booking-draft";
import {
  countUnavailablePackageAddons,
  defaultServicePax,
  includesService,
  isSeparateVenue,
} from "@event-management/contracts/booking-day-choices";
import {
  priceBookingDay,
  type BookingDayPriceLine,
  type PricedService,
} from "@event-management/contracts/booking-day-price";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import { createAuditEventData } from "../../data/audit/create-audit-event.js";
import { activeOrganizerManager } from "../../data/auth/can-admin-access-organizer.js";
import { loadPackageServices } from "../../data/packages/load-package-services.js";
import { packageServiceTerms } from "../packages/package-service-card.js";
import {
  findAgreedQuotation,
  findLatestDeliveredQuotation,
  findRetainedQuotationSelections,
  mapQuotationItem,
  quotationItemAmount,
} from "../../data/quotations/find-quotation.js";
import type { Database } from "../../data/quotations/quotation-revision.js";
import type { DB } from "../../db/types.js";
import { utcTimestampSql } from "../../utils/sql-page.js";
import { serviceError } from "../../utils/service-result.js";

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

function identityUuid(parts: string[]) {
  const digest = hash(parts);

  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

export function draftRevision(id: string, updatedAt: string) {
  return identityUuid([id, updatedAt]);
}

const money = (value: number | null) =>
  value === null ? null : pesosToCentavos(value);

const minor = (value: string | null) => {
  if (value === null) return null;

  const amount = Number(value);

  return Number.isSafeInteger(amount) ? amount : null;
};

const catalogItem = (item: QuotationItemInput) =>
  item.type !== "fee" && item.type !== "discount";

const listingKey = (item: QuotationItemInput) =>
  `${item.type}:${item.packageId ?? item.venueId ?? item.serviceId ?? ""}`;

const addonUuid = z.uuid().toLowerCase();

const isExtra = (item: QuotationItemInput) =>
  item.part != null && item.part !== "base";

type ServiceBreakdown = ReturnType<typeof serviceBreakdown>;

function serviceBreakdown(
  service: PricedService,
  lines: QuotationItemInput[],
  guestCount: number | null,
  included: boolean,
) {
  const guests = lines.find((item) => item.part === "guests");

  const hours = lines.find((item) => item.part === "hours");

  const base = lines.find((item) => !isExtra(item));

  const isRate = service.pricingMode === "rate";

  return {
    pricingMode: service.pricingMode,
    basePriceMinor:
      base?.unitPriceMinor ??
      service.packageTerms?.addPriceMinor ??
      service.basePriceMinor,
    pax:
      service.requestedPax ??
      (included || service.packageTerms
        ? null
        : (defaultServicePax(guestCount) ?? null)),
    minutes:
      service.requestedHours == null
        ? null
        : Math.round(service.requestedHours * 60),
    includedPax:
      service.pricingMode === "base_excess" ? service.includedPax : null,
    includedMinutes:
      service.pricingMode === "base_excess" ? service.includedMinutes : null,
    extraPax: guests?.quantity ?? 0,
    extraHours: hours?.quantity ?? 0,
    extraPaxRateMinor: guests?.unitPriceMinor ?? service.extraPaxRateMinor,
    extraHourRateMinor: hours?.unitPriceMinor ?? service.extraHourRateMinor,
    amountMinor: lines.reduce(
      (sum, item) => sum + (item.fixedPriceMinor ?? 0),
      0,
    ),
    ...(isRate && {
      rateUnit: service.rateUnit,
      billedPax: service.rateUnit === "pax" ? (base?.quantity ?? null) : null,
    }),
  };
}

export async function hasActiveQuotationManager(
  trx: Transaction<DB>,
  organizerId: string,
  actor: string,
) {
  return Boolean(
    await trx
      .selectFrom("organizer_memberships")
      .select("role")
      .where("organizer_id", "=", organizerId)
      .where("user_id", "=", actor)
      .where(activeOrganizerManager("organizer_memberships"))
      .forShare()
      .executeTakeFirst(),
  );
}

export function quotationItemKey(item: QuotationItemInput) {
  return `${listingKey(item)}:${item.part ?? "base"}:${item.addonId ?? ""}`;
}

function inheritedQuotationItems(
  agreed: QuotationItemInput[],
  catalog: QuotationItemInput[],
  retained: Awaited<ReturnType<typeof findRetainedQuotationSelections>>,
  agreedQuantities: Record<string, number>,
) {
  const current = new Map(
    catalog.map((item) => [quotationItemKey(item), item]),
  );

  const stableListings = new Set<string>();
  const retainedBases = new Set<string>();

  if (retained.package_id) {
    retainedBases.add(`package:${retained.package_id}`);

    if (retained.package_choices_unchanged)
      stableListings.add(`package:${retained.package_id}`);
  }

  if (retained.venue_id) {
    retainedBases.add(`venue:${retained.venue_id}`);

    if (retained.venue_choices_unchanged)
      stableListings.add(`venue:${retained.venue_id}`);
  }

  const catalogBases = new Set(
    catalog.filter((item) => !isExtra(item)).map(listingKey),
  );

  const agreedBases = new Set(
    agreed.filter((item) => !isExtra(item)).map(listingKey),
  );

  for (const serviceId of retained.service_ids) {
    const key = `service:${serviceId}`;

    if (
      retained.service_choices_unchanged_ids.includes(serviceId) &&
      (retained.package_id || (catalogBases.has(key) && agreedBases.has(key)))
    )
      stableListings.add(key);
    else retainedBases.add(key);
  }

  const carried = agreed.filter((item) => {
    const listing = listingKey(item);

    if (!catalogItem(item) || stableListings.has(listing)) return true;

    if (!retainedBases.has(listing)) return false;

    const key = quotationItemKey(item);
    const suggested = current.get(key);

    if (!isExtra(item)) return item.type === "service" || Boolean(suggested);

    return (
      suggested !== undefined &&
      suggested.quantity === (agreedQuantities[key] ?? item.quantity)
    );
  });

  const carriedKeys = new Set(carried.map(quotationItemKey));

  const added = catalog.filter((item) => {
    const listing = listingKey(item);
    const key = quotationItemKey(item);

    return (
      !stableListings.has(listing) &&
      !carriedKeys.has(key) &&
      !(
        retainedBases.has(listing) &&
        isExtra(item) &&
        agreedQuantities[key] === item.quantity
      )
    );
  });

  return {
    items: [...carried, ...added].map((item, sortOrder) => ({
      ...item,
      sortOrder,
    })),
    carriedKeys,
    stableListings,
    addedKeys: added.map(quotationItemKey),
  };
}

export async function dailyBasis(
  db: Database,
  bookingId: string,
  dayId: string,
  lock = false,
) {
  let dayQuery = db
    .selectFrom("event_days as d")
    .innerJoin("booking_requests as b", "b.id", "d.booking_request_id")
    .leftJoin("inquiry_workflows as w", "w.booking_request_id", "b.id")
    .selectAll("d")
    .select([
      "b.organizer_id",
      "b.customer_id",
      "b.time_zone",
      "b.status as booking_status",
      "b.submitted_at",
      "w.closed_at as workflow_closed_at",
      sql<string>`d.event_date::text`.as("event_date_text"),
      utcTimestampSql("d.updated_at").as("revision"),
    ])
    .where("d.id", "=", dayId)
    .where("b.id", "=", bookingId)
    .where("b.submitted_at", "is not", null);

  if (lock) dayQuery = dayQuery.forUpdate("d");

  const day = await dayQuery.executeTakeFirst();

  if (!day) return undefined;

  let pkgQuery = db
    .selectFrom("event_days_package as sel")
    .innerJoin("packages as p", "p.id", "sel.package_id")
    .innerJoin("package_versions as pv", "pv.id", "sel.package_version_id")
    .selectAll("pv")
    .select([
      "p.id as id",
      "p.archived_at",
      "p.updated_at",
      "sel.package_version_id",
    ])
    .select([
      "sel.notes as selection_notes",
      "sel.added_by",
      "sel.addon_quantities",
    ])
    .where("sel.event_day_id", "=", dayId)
    .where("p.organizer_id", "=", day.organizer_id);
  let venueQuery = db
    .selectFrom("event_days_venue as sel")
    .innerJoin("venues as v", "v.id", "sel.venue_id")
    .innerJoin("venue_versions as vv", "vv.id", "sel.venue_version_id")
    .selectAll("vv")
    .select([
      "v.id as id",
      "v.archived_at",
      "v.updated_at",
      "sel.venue_version_id",
    ])
    .select([
      "sel.notes as selection_notes",
      "sel.added_by",
      "sel.excess_minutes",
    ])
    .where("sel.event_day_id", "=", dayId)
    .where("v.organizer_id", "=", day.organizer_id);
  let serviceQuery = db
    .selectFrom("event_days_services as sel")
    .innerJoin("services as s", "s.id", "sel.service_id")
    .innerJoin("service_versions as sv", "sv.id", "sel.service_version_id")
    .select([
      "s.id",
      "s.archived_at",
      "sel.service_version_id",
      "sv.name",
      "sv.description",
      "sv.pricing_mode",
      "sv.base_price_minor",
      "sv.rate_unit",
      "sv.included_pax",
      "sv.included_minutes",
      "sv.extra_pax_rate_minor",
      "sv.extra_hour_rate_minor",
    ])
    .select([
      sql<unknown>`sel.addon_quantities`.as("addon_quantities"),
      "sel.requested_hours",
      "sel.requested_pax",
      "sel.notes as selection_notes",
      "sel.added_by",
    ])
    .where("sel.event_day_id", "=", dayId)
    .where("s.organizer_id", "=", day.organizer_id)
    .orderBy("s.id");

  if (lock) {
    pkgQuery = pkgQuery.forShare("p");
    venueQuery = venueQuery.forShare("v");
    serviceQuery = serviceQuery.forShare("s");
  }

  const pkg = await pkgQuery.executeTakeFirst();
  const venue = await venueQuery.executeTakeFirst();
  const services = await serviceQuery.execute();
  const packageServices = await loadPackageServices(
    db,
    pkg ? [pkg.package_version_id] : [],
  );

  const packageVenueIds = pkg
    ? (
        await sql<{ venue_id: string }>`
        select venue_id from package_version_venues
        where package_version_id = ${pkg.package_version_id}
          and organizer_id = ${day.organizer_id}
        order by sort_order, venue_id
      `.execute(db)
      ).rows.map((row) => row.venue_id)
    : [];

  const packageServiceById = new Map(
    packageServices.map((row) => [row.service_id, row]),
  );

  // Included pricing follows the package pin. Requested hours and guests stay on the day.
  const serviceVersions = services.map((selection) => {
    const included = packageServiceById.get(selection.id);

    if (!included) return selection;

    return {
      ...selection,
      service_version_id: included.service_version_id,
      name: included.name,
      description: included.description,
    };
  });

  // Included services use the version pinned by the package, not the day alias.
  const serviceVersionIds = serviceVersions.map(
    (service) => service.service_version_id,
  );

  const serviceAddonRows = serviceVersionIds.length
    ? (
        await sql<{ id: string; addons: unknown }>`
        select id, addons from service_versions
        where id = any(${serviceVersionIds}::uuid[])
      `.execute(db)
      ).rows
    : [];

  const serviceAddons = new Map(
    serviceAddonRows.map((row) => [row.id, row.addons]),
  );

  const packageAddons = packageAddonChoicesSchema
    .parse(pkg?.addon_quantities ?? [])
    .sort((a, b) => a.addonId.localeCompare(b.addonId));

  const pricedPackage = pkg
    ? {
        id: pkg.id,
        name: pkg.name,
        priceMinor: money(pkg.price),
        includedGuests: pkg.max_guests,
        durationMinutes: pkg.duration_minutes,
        addons: packageAddonsSchema.safeParse(pkg.addons).data ?? [],
        venueIds: packageVenueIds,
        includedServiceIds: packageServices
          .filter((row) => Number(row.add_price_minor) === 0)
          .map((row) => row.service_id),
      }
    : null;

  const pricedVenue = venue
    ? {
        id: venue.id,
        name: venue.name,
        priceMinor: money(venue.fixed_price_pesos),
        overtimeRateMinor: minor(venue.overtime_rate_minor),
        excessMinutes: venue.excess_minutes,
      }
    : null;

  const pricedServices = serviceVersions.map((service): PricedService => {
    const row = packageServiceById.get(service.id);
    // An included service is priced by its package row, never by the live service.
    const terms = row ? packageServiceTerms(row) : null;

    return {
      id: service.id,
      name: service.name,
      ...(terms
        ? { ...terms, packageTerms: terms }
        : {
            pricingMode: service.pricing_mode,
            basePriceMinor: minor(service.base_price_minor),
            rateUnit: service.rate_unit as ServiceRateUnit | null,
            includedPax: service.included_pax,
            includedMinutes: service.included_minutes,
            extraPaxRateMinor: minor(service.extra_pax_rate_minor),
            extraHourRateMinor: minor(service.extra_hour_rate_minor),
          }),
      addons: packageAddonsSchema.parse(
        serviceAddons.get(service.service_version_id) ?? [],
      ),
      addonQuantities: packageAddonChoicesSchema.parse(
        service.addon_quantities ?? [],
      ),
      requestedPax: service.requested_pax,
      requestedHours:
        service.requested_hours === null
          ? null
          : Number(service.requested_hours),
    };
  });

  const price = priceBookingDay(
    {
      guestCount: day.guest_count,
      package: pricedPackage,
      packageAddons,
      venue: pricedVenue,
      services: pricedServices,
    },
    { linesOnly: true },
  );
  const unpricedVenueExcessMinutes =
    venue?.overtime_rate_minor === null &&
    isSeparateVenue(venue.id, pricedPackage)
      ? venue.excess_minutes
      : 0;

  const catalog = new Map<
    string,
    { description: string | null; archived_at: Date | null }
  >([
    ...(pkg ? [[`package:${pkg.id}`, pkg] as const] : []),
    ...(venue ? [[`venue:${venue.id}`, venue] as const] : []),
    ...serviceVersions.map(
      (service) => [`service:${service.id}`, service] as const,
    ),
  ]);

  const selectedServices = new Map(
    pricedServices.map((service) => [service.id, service]),
  );

  const toItem = (
    line: BookingDayPriceLine,
    sortOrder: number,
  ): QuotationItemInput => {
    const {
      source,
      sourceId,
      part,
      addonId,
      name,
      quantity,
      unitRateMinor,
      amountMinor,
    } = line;
    const listing = catalog.get(`${source}:${sourceId}`);
    const hours =
      part === "base" ? selectedServices.get(sourceId)?.requestedHours : null;
    const fields = {
      id: randomUUID(),
      name,
      description: part === "base" ? listing?.description || null : null,
      part,
      addonId:
        addonId === null
          ? null
          : (addonUuid.safeParse(addonId).data ??
            identityUuid(["quotation-addon", sourceId, addonId])),
      // An unresolved per-unit service can have no input quantity yet.
      quantity: Number(quantity.toFixed(4)) || 1,
      unitPriceMinor: unitRateMinor,
      fixedPriceMinor: amountMinor,
      totalHours: hours && Number.isInteger(hours) && hours > 0 ? hours : null,
      sortOrder,
    };

    switch (source) {
      case "package":
        return {
          ...fields,
          type: source,
          packageId: sourceId,
          venueId: null,
          serviceId: null,
        };
      case "venue":
        return {
          ...fields,
          type: source,
          packageId: null,
          venueId: sourceId,
          serviceId: null,
        };
      case "service":
        return {
          ...fields,
          type: source,
          packageId: null,
          venueId: null,
          serviceId: sourceId,
        };
    }
  };

  const items = price.lines
    .filter(
      (line) =>
        !line.included &&
        !(line.part === "overtime" && unpricedVenueExcessMinutes),
    )
    .map(toItem);

  const extraChoices = Object.fromEntries(
    items.filter(isExtra).map((item) => {
      const service =
        item.type === "service"
          ? selectedServices.get(item.serviceId)
          : undefined;
      const choice =
        item.part === "overtime"
          ? pricedVenue?.excessMinutes
          : item.part === "guests"
            ? service
              ? (service.requestedPax ?? defaultServicePax(day.guest_count))
              : day.guest_count
            : item.part === "hours" && service
              ? service.requestedHours
              : item.quantity;

      return [quotationItemKey(item), choice ?? null];
    }),
  );

  const serviceBlockers = new Map<string, string>();

  for (const problem of price.problems)
    if (problem.source === "service")
      serviceBlockers.set(
        problem.sourceId,
        problem.message
          .replace(
            /^Requested (pax|duration) exceeds/,
            `${selectedServices.get(problem.sourceId)?.name} exceeds`,
          )
          .replace(/maximum of (\d+)\.$/, "maximum of $1 pax."),
      );

  for (const service of pricedServices) {
    const base = items.find(
      (item) => item.serviceId === service.id && !isExtra(item),
    );

    if (
      !base ||
      base.fixedPriceMinor !== null ||
      service.pricingMode !== "rate" ||
      serviceBlockers.has(service.id)
    )
      continue;

    const messages = {
      pax:
        service.requestedPax == null && day.guest_count == null
          ? "is priced per pax. Set the guest count first"
          : "is priced outside the supported range",
      hour: !service.requestedHours
        ? "is priced per hour. Set the requested hours first"
        : "is priced outside the supported range",
    };
    serviceBlockers.set(
      service.id,
      `${service.name} ${
        service.rateUnit ? messages[service.rateUnit] : "is missing a rate unit"
      }`,
    );
  }

  const scope = {
    organizerId: day.organizer_id,
    customerId: day.customer_id,
    day: {
      id: day.id,
      date: day.event_date_text,
      timeZone: day.time_zone,
      notes: day.notes,
      guestCount: day.guest_count,
      setup: day.setup,
      startsAt: day.starts_at,
      endsAt: day.ends_at,
      venueKind: day.venue_kind ?? "none",
      customerVenueName: day.customer_venue_name?.trim() || null,
      customerVenueAddress: day.customer_venue_address?.trim() || null,
      customerVenueInstructions:
        day.customer_venue_instructions?.trim() || null,
    },
    package: pkg && [
      pkg.id,
      pkg.package_version_id,
      pkg.added_by,
      pkg.selection_notes,
    ],
    venue: venue && [
      venue.id,
      venue.venue_version_id,
      venue.added_by,
      venue.selection_notes,
    ],
    services: services.map((s) => [
      s.id,
      s.service_version_id,
      s.requested_hours,
      s.requested_pax,
      s.added_by,
      s.selection_notes,
      s.addon_quantities,
    ]),
  };

  const { notes: _notes, ...materialDay } = scope.day;
  const scopeChoices = {
    packageAddons,
    venueExcessMinutes: venue?.excess_minutes,
  };
  const latestDelivered = await findLatestDeliveredQuotation(db, dayId);
  const deliveredSnapshot = readQuotationSnapshot(
    latestDelivered?.day_snapshot,
  );

  const unchangedExtraKeys = items
    .filter((item) => {
      if (!isExtra(item)) return false;

      const key = quotationItemKey(item);

      return (
        deliveredSnapshot.extraQuantities?.[key] === item.quantity &&
        (!deliveredSnapshot.extraChoices ||
          deliveredSnapshot.extraChoices[key] === extraChoices[key])
      );
    })
    .map(quotationItemKey);

  const agreed =
    day.status === "scheduled"
      ? await findAgreedQuotation(db, dayId)
      : undefined;

  const versionIds = {
    package: pkg
      ? new Map([[pkg.id, pkg.package_version_id]])
      : new Map<string, string>(),
    venue: venue
      ? new Map([[venue.id, venue.venue_version_id]])
      : new Map<string, string>(),
    services: new Map(serviceVersions.map((s) => [s.id, s.service_version_id])),
  };

  const agreedItems =
    agreed?.items.map(({ amountMinor: _amountMinor, ...item }) => item) ?? [];

  const agreedRows = new Map(agreed?.itemRows.map((row) => [row.id, row]));

  const previousPackageLine = agreed?.itemRows.find((row) => row.package_id);

  const samePackage =
    (previousPackageLine?.package_version_id ?? null) ===
    (pkg?.package_version_id ?? null);

  const currentAgreedItems = agreedItems.filter((item) => {
    const row = agreedRows.get(item.id);

    if (!row) return false;

    if (row.package_id)
      return row.package_version_id === versionIds.package.get(row.package_id);

    if (row.venue_id)
      return row.venue_version_id === versionIds.venue.get(row.venue_id);

    if (row.service_id)
      return (
        row.service_version_id === versionIds.services.get(row.service_id) &&
        (samePackage || !packageServiceById.has(row.service_id))
      );

    return true;
  });

  const agreedSnapshot = agreed?.day_snapshot as
    | {
        extraQuantities?: Record<string, number>;
        servicePricing?: Record<string, ServiceBreakdown>;
      }
    | undefined;
  const retained = agreed
    ? await findRetainedQuotationSelections(db, agreed.dayIds)
    : undefined;

  const stableSelections = retained && {
    ...retained,
    package_id: samePackage ? retained.package_id : null,
    venue_id:
      retained.venue_id &&
      currentAgreedItems.some((item) => item.venueId === retained.venue_id)
        ? retained.venue_id
        : null,
    service_ids: retained.service_ids.filter((id) =>
      currentAgreedItems.some((item) => item.serviceId === id),
    ),
  };

  const inherited = stableSelections
    ? inheritedQuotationItems(
        currentAgreedItems,
        items,
        stableSelections,
        agreedSnapshot?.extraQuantities ?? {},
      )
    : undefined;
  const carriedKeys =
    inherited?.carriedKeys ?? new Set(currentAgreedItems.map(quotationItemKey));

  const quoteItems = inherited?.items ?? (agreed ? currentAgreedItems : items);

  const packageServiceTimeBlocker = price.problems.find(
    ({ code, sourceId }) =>
      code === "package_service_time" &&
      !(
        samePackage &&
        retained?.package_choices_unchanged &&
        retained.service_ids.includes(sourceId)
      ),
  )?.message;

  const archivedKeys = new Set(
    quoteItems
      .filter((item) => catalog.get(listingKey(item))?.archived_at)
      .map(quotationItemKey),
  );

  const stable = inherited?.stableListings ?? new Set<string>();

  const catalogRevision = (frozen: ReadonlySet<string>) => ({
    package: pkg &&
      !frozen.has(`package:${pkg.id}`) && [
        pkg.id,
        pkg.package_version_id,
        pkg.price,
        pkg.contents,
        pkg.duration_minutes,
        pkg.default_down_payment_minor,
        packageVenueIds,
        pkg.venue_is_optional,
        pkg.archived_at,
      ],
    venue: venue &&
      !frozen.has(`venue:${venue.id}`) && [
        venue.id,
        venue.venue_version_id,
        venue.fixed_price_pesos,
        venue.archived_at,
      ],
    services: serviceVersions
      .filter((s) => !frozen.has(`service:${s.id}`))
      .map((s) => [
        s.id,
        s.service_version_id,
        s.pricing_mode,
        s.base_price_minor,
        s.included_pax,
        s.included_minutes,
        s.extra_pax_rate_minor,
        s.extra_hour_rate_minor,
        s.rate_unit,
        serviceAddons.get(s.service_version_id),
        s.archived_at,
      ]),
  });

  const catalogPricing = catalogRevision(stable);

  const pricing = {
    ...catalogPricing,
    packageAddons: catalogPricing.package && [pkg?.max_guests, pkg?.addons],
    packageServices:
      catalogPricing.package &&
      packageServices.map((row) => [
        row.service_id,
        row.add_price_minor,
        row.included_pax,
        row.included_minutes,
        row.allow_extra_guests,
        row.extra_pax_rate_minor,
        row.allow_extra_hours,
        row.extra_hour_rate_minor,
        row.sort_order,
      ]),
    venueOvertimeRate: catalogPricing.venue && venue?.overtime_rate_minor,
  };

  const draft = await db
    .selectFrom("event_days_quotations as q")
    .innerJoin("booking_quotations as bq", "bq.id", "q.booking_quotation_id")
    .selectAll("q")
    .select([
      "bq.version",
      utcTimestampSql("q.updated_at").as("revision_timestamp"),
    ])
    .where("q.event_day_id", "=", dayId)
    .where("bq.status", "=", "draft")
    .executeTakeFirst();

  const legacySelection = packageAddons.length === 0 && !venue?.excess_minutes;

  const isLegacy = (section: { day_snapshot: unknown } | undefined) =>
    section &&
    readQuotationSnapshot(section.day_snapshot).linePricingVersion ===
      undefined;

  let legacyPricingRevision: string | undefined;

  if (legacySelection && (isLegacy(latestDelivered) || isLegacy(draft))) {
    const legacyFrozen = new Set<string>();

    const legacyCatalog = [
      ...(pkg ? [`package:${pkg.id}`] : []),
      ...(venue ? [`venue:${venue.id}`] : []),
      ...services
        .filter((service) => !includesService(pricedPackage, service.id))
        .map((service) => `service:${service.id}`),
    ];

    if (retained) {
      for (const item of agreedItems) {
        const key = listingKey(item);

        if (
          (item.type === "package" &&
            item.packageId === retained.legacy_package_id) ||
          (item.type === "venue" &&
            item.venueId === retained.legacy_venue_id) ||
          (item.type === "service" &&
            retained.service_ids.includes(item.serviceId) &&
            (retained.legacy_package_id !== null ||
              legacyCatalog.includes(key)))
        )
          legacyFrozen.add(key);
      }

      if (retained.legacy_package_id)
        for (const id of retained.service_ids)
          legacyFrozen.add(`service:${id}`);
    }

    const legacyPricing = catalogRevision(legacyFrozen);
    legacyPricingRevision = hash(
      agreed
        ? {
            agreed: agreed.id,
            ...(retained && {
              pricing: legacyPricing,
              added: legacyCatalog.filter((key) => !legacyFrozen.has(key)),
            }),
          }
        : legacyPricing,
    );
  }

  const revisions = {
    scopeRevision: hash({ ...scope, ...scopeChoices }),
    materialScopeRevision: hash({
      ...scope,
      day: materialDay,
      ...scopeChoices,
    }),
    legacyScopeRevision:
      legacySelection && !packageServiceTimeBlocker ? hash(scope) : undefined,
    legacyPricingRevision,
    pricingRevision: hash(
      agreed
        ? {
            agreed: agreed.id,
            ...(inherited && { pricing, added: inherited.addedKeys }),
          }
        : pricing,
    ),
  };
  const draftSnapshot = draft ? readQuotationSnapshot(draft.day_snapshot) : null;
  const draftPricingBasis = draftSnapshot
    ? matchQuotationSnapshot(revisions, draftSnapshot)
    : null;
  const legacyDraftSnapshot =
    draftPricingBasis === "legacy" ? draftSnapshot ?? undefined : undefined;

  // A matching pre-itemization draft can be reviewed with its original
  // bundled prices. Its saved lines remain the server's pricing authority.
  const legacyDraftItems =
    legacyDraftSnapshot && draft
      ? (
          await db
            .selectFrom("event_days_quotations_items")
            .selectAll()
            .where("quotation_id", "=", draft.id)
            .where("item_type", "not in", ["fee", "discount"])
            .orderBy("sort_order")
            .orderBy("id")
            .execute()
        )
          .map(mapQuotationItem)
          .map(({ amountMinor: _amountMinor, ...item }) => item)
      : undefined;

  return {
    day,
    venue,
    versionIds,
    items: legacyDraftItems ?? quoteItems,
    carriedKeys: legacyDraftItems
      ? new Set(legacyDraftItems.map(quotationItemKey))
      : carriedKeys,
    legacyDraftSnapshot,
    archivedKeys,
    catalogItems: items,
    extraChoices,
    unchangedExtraKeys,
    serviceBlockers,
    packageServiceTimeBlocker,
    pricedPackage,
    pricedServices,
    agreedSnapshot,
    currentAgreedItems,
    unpricedVenueExcessMinutes,
    unavailablePackageAddonCount: countUnavailablePackageAddons(
      packageAddons,
      pricedPackage?.addons ?? [],
    ),
    agreed,
    offer: latestDelivered?.status === "sent" ? latestDelivered : undefined,
    latestDelivered,
    draft,
    draftPricingBasis,
    draftAdjustmentOrigins: quotationDraftSchema.shape.adjustmentOrigins.safeParse(
      draftSnapshot?.adjustmentOrigins,
    ).data,
    draftAdjustmentInputIds:
      quotationDraftSchema.shape.adjustmentInputIds.safeParse(
        draftSnapshot?.adjustmentInputIds,
      ).data,
    ...revisions,
  };
}

export type DailyBasis = NonNullable<Awaited<ReturnType<typeof dailyBasis>>>;

type QuotationSnapshot = {
  adjustmentOrigins?: unknown;
  adjustmentInputIds?: unknown;
  extraChoices?: Record<string, number | null>;
  linePricingVersion?: number;
  scopeRevision?: string;
  materialScopeRevision?: string;
  pricingRevision?: string;
  extraQuantities?: Record<string, number>;
};

function readQuotationSnapshot(value: unknown): QuotationSnapshot {
  return (typeof value === "string" ? JSON.parse(value) : value) ?? {};
}

type QuotationRevisions = {
  scopeRevision: string;
  materialScopeRevision: string;
  pricingRevision: string;
  legacyScopeRevision?: string;
  legacyPricingRevision?: string;
};

function matchQuotationSnapshot(
  basis: QuotationRevisions,
  snapshot: QuotationSnapshot,
  ignorePricing = false,
): "current" | "legacy" | null {
  const materialMatches =
    basis.materialScopeRevision === snapshot.materialScopeRevision;

  if (
    snapshot.linePricingVersion === undefined &&
    basis.legacyScopeRevision !== undefined &&
    (basis.legacyScopeRevision === snapshot.scopeRevision || materialMatches) &&
    (ignorePricing ||
      (basis.legacyPricingRevision !== undefined &&
        basis.legacyPricingRevision === snapshot.pricingRevision))
  )
    return "legacy";

  if (
    (basis.scopeRevision === snapshot.scopeRevision || materialMatches) &&
    (ignorePricing || basis.pricingRevision === snapshot.pricingRevision)
  )
    return "current";

  return null;
}

const notesScopeAction = "quotation.notes_scope_preserved";
const notesScopeEntity = "quotation_day";

async function findPreservedNotesScope(
  db: Database,
  basis: DailyBasis,
  sectionId: string,
  scopeRevision: string,
) {
  return db
    .selectFrom("audit_events")
    .select(sql<string>`metadata ->> 'pricingBasis'`.as("pricingBasis"))
    .where("organizer_id", "=", basis.day.organizer_id)
    .where("action", "=", notesScopeAction)
    .where("entity_type", "=", notesScopeEntity)
    .where("entity_id", "=", sectionId)
    .where(sql<string>`metadata ->> 'scopeRevision'`, "=", scopeRevision)
    .where(
      sql<string>`metadata ->> 'materialScopeRevision'`,
      "=",
      basis.materialScopeRevision,
    )
    .executeTakeFirst();
}

export async function matchesIssuedQuotationRevisions(
  db: Database,
  basis: DailyBasis,
  section: { id: string; day_snapshot: unknown },
  ignorePricing: boolean,
) {
  const snapshot = readQuotationSnapshot(section.day_snapshot);
  const currentPricing =
    ignorePricing || basis.pricingRevision === snapshot.pricingRevision;

  if (matchQuotationSnapshot(basis, snapshot, ignorePricing)) return true;

  if (!snapshot.scopeRevision || snapshot.materialScopeRevision) return false;

  const preserved = await findPreservedNotesScope(
    db,
    basis,
    section.id,
    snapshot.scopeRevision,
  );

  if (preserved?.pricingBasis === "current") return currentPricing;

  return (
    preserved?.pricingBasis === "legacy" &&
    snapshot.linePricingVersion === undefined &&
    (ignorePricing ||
      (basis.legacyPricingRevision !== undefined &&
        basis.legacyPricingRevision === snapshot.pricingRevision))
  );
}

export async function preserveQuotationNotesScope(
  trx: Transaction<DB>,
  bookingId: string,
  dayId: string,
  actorId: string,
) {
  const sections = await trx
    .selectFrom("event_days_quotations as section")
    .innerJoin(
      "booking_quotations as quotation",
      "quotation.id",
      "section.booking_quotation_id",
    )
    .select(["section.id", "section.day_snapshot", "quotation.status"])
    .where("quotation.booking_request_id", "=", bookingId)
    .where("section.event_day_id", "=", dayId)
    .where((eb) =>
      eb.or([
        eb("quotation.status", "=", "sent"),
        eb.and([
          eb("quotation.status", "=", "draft"),
          eb("section.reviewed_at", "is not", null),
        ]),
      ]),
    )
    .execute();

  const unmarked = sections
    .map((section) => ({
      ...section,
      snapshot: readQuotationSnapshot(section.day_snapshot),
    }))
    .filter(
      ({ snapshot }) =>
        snapshot.scopeRevision && !snapshot.materialScopeRevision,
    );

  if (!unmarked.length) return;

  const basis = await dailyBasis(trx, bookingId, dayId);

  if (!basis) return;

  const draft = unmarked.find(({ status }) => status === "draft");

  // Fill in private proof before the Notes change, without changing the review revision.
  if (draft && draft.id === basis.draft?.id && basis.draftPricingBasis)
    await trx
      .updateTable("event_days_quotations")
      .set({
        day_snapshot: sql`jsonb_set(day_snapshot, '{materialScopeRevision}', to_jsonb(${basis.materialScopeRevision}::text))`,
      })
      .where("id", "=", draft.id)
      .executeTakeFirstOrThrow();

  const offer = unmarked.find(({ status }) => status === "sent");

  const snapshot = offer?.snapshot;

  if (!offer || !snapshot?.scopeRevision) return;

  const pricingBasis = matchQuotationSnapshot(basis, snapshot, true);

  // Only a section whose scope still matches before this edit can gain a record.
  // Keep issued snapshots immutable and store no private Notes content.
  if (
    !pricingBasis ||
    (await findPreservedNotesScope(
      trx,
      basis,
      offer.id,
      snapshot.scopeRevision,
    ))
  )
    return;

  await createAuditEventData(trx, {
    organizer_id: basis.day.organizer_id,
    actor_id: actorId,
    action: notesScopeAction,
    entity_type: notesScopeEntity,
    entity_id: offer.id,
    metadata: JSON.stringify({
      scopeRevision: snapshot.scopeRevision,
      materialScopeRevision: basis.materialScopeRevision,
      pricingBasis,
    }),
  });
}

export function validateBasis(
  basis: DailyBasis,
  input: SaveQuotationDraftInput,
) {
  if (
    basis.day.workflow_closed_at !== null ||
    ["cancelled", "declined"].includes(basis.day.booking_status) ||
    !["requested", "scheduled"].includes(basis.day.status)
  )
    return serviceError("This event day is closed for quotation", 409);

  if (
    basis.day.revision !== input.expectedDayUpdatedAt ||
    basis.scopeRevision !== input.expectedScopeRevision ||
    basis.pricingRevision !== input.expectedPricingRevision ||
    (basis.offer?.id ?? null) !== (input.currentOffer?.id ?? null) ||
    (basis.offer?.revision ?? null) !==
      (input.currentOffer?.updatedAt ?? null) ||
    (basis.draft
      ? draftRevision(basis.draft.id, basis.draft.revision_timestamp)
      : null) !== input.expectedDraftRevision
  )
    return serviceError(
      "The event day, quotation or draft changed. Refresh before continuing",
      409,
    );

  return validateQuotationSelection(basis, input.items);
}

export function validateQuotationSelection(
  basis: DailyBasis,
  items: QuotationItemInput[],
) {
  if (basis.packageServiceTimeBlocker)
    return serviceError(basis.packageServiceTimeBlocker, 400);

  if (
    basis.agreed?.event_day_id !== basis.day.id &&
    [...basis.archivedKeys].some((key) => !basis.carriedKeys.has(key))
  )
    return serviceError("A selected catalog item is unavailable", 409);

  const selected = new Map(
    basis.items
      .filter(catalogItem)
      .map((item) => [quotationItemKey(item), item]),
  );

  const supplied = items.filter(catalogItem).map(quotationItemKey);
  const suppliedKeys = new Set(supplied);

  if (
    suppliedKeys.size !== supplied.length ||
    supplied.some((key) => !selected.has(key)) ||
    [...selected].some(
      ([key, item]) =>
        (!isExtra(item) || (item.type === "service" && item.part === "item")) &&
        !suppliedKeys.has(key),
    )
  )
    return serviceError(
      "Quotation items must match the selected event day",
      400,
    );

  for (const item of items) {
    const key = quotationItemKey(item);
    const original = selected.get(key);
    const carried = basis.carriedKeys.has(key);

    if (item.type === "service" && !carried) {
      const blocker = basis.serviceBlockers.get(item.serviceId);

      if (blocker) return serviceError(blocker, 400);
    }

    if (item.fixedPriceMinor === null)
      return serviceError(
        `Set a fixed price for ${item.name} before saving`,
        400,
      );

    if (!catalogItem(item)) {
      if (
        item.part != null ||
        item.addonId != null ||
        (item.quantity ?? 1) !== 1 ||
        item.totalHours !== null
      )
        return serviceError(
          "Fees and discounts must have a single fixed price",
          400,
        );

      continue;
    }

    if (isExtra(item)) {
      if (
        item.type === "service" &&
        item.part === "item" &&
        (!original ||
          item.quantity !== original.quantity ||
          item.unitPriceMinor !== original.unitPriceMinor ||
          item.fixedPriceMinor !== original.fixedPriceMinor)
      )
        return serviceError(
          "Service add-on pricing must match the selected event day",
          400,
        );

      if (
        item.totalHours !== null ||
        !quotationExtraAmountMatches(
          item.quantity,
          item.unitPriceMinor,
          item.fixedPriceMinor,
        )
      )
        return serviceError(
          "Extra amounts must equal a whole quantity times the unit price",
          400,
        );

      continue;
    }

    const matches = (line: QuotationItemInput | undefined) =>
      line?.fixedPriceMinor === item.fixedPriceMinor &&
      line?.totalHours === item.totalHours &&
      (item.quantity === undefined || line.quantity === item.quantity) &&
      (item.unitPriceMinor === undefined ||
        line.unitPriceMinor === item.unitPriceMinor);

    if (matches(original)) continue;

    if (
      carried &&
      !basis.legacyDraftSnapshot &&
      !basis.archivedKeys.has(key) &&
      matches(basis.catalogItems.find((line) => quotationItemKey(line) === key))
    )
      continue;

    return serviceError(
      `Pricing for ${item.name} must match the selected event day`,
      400,
    );
  }

  return null;
}

export async function writeDraft(
  trx: Transaction<DB>,
  basis: DailyBasis,
  actor: string,
  input: SaveQuotationDraftInput,
) {
  const id = basis.draft?.id ?? randomUUID();
  let header = await trx
    .selectFrom("booking_quotations")
    .select(["id", "version"])
    .where("booking_request_id", "=", basis.day.booking_request_id)
    .where("status", "=", "draft")
    .executeTakeFirst();

  if (!header) {
    const previous = await trx
      .selectFrom("booking_quotations")
      .select(["id", "version"])
      .where("booking_request_id", "=", basis.day.booking_request_id)
      .where("status", "in", ["sent", "outdated"])
      .orderBy("version", "desc")
      .executeTakeFirst();
    const max = await trx
      .selectFrom("booking_quotations")
      .select(sql<number>`coalesce(max(version), 0)::int`.as("version"))
      .where("booking_request_id", "=", basis.day.booking_request_id)
      .executeTakeFirstOrThrow();
    header = { id: randomUUID(), version: max.version + 1 };
    await trx
      .insertInto("booking_quotations")
      .values({
        id: header.id,
        booking_request_id: basis.day.booking_request_id,
        version: header.version,
        status: "draft",
        currency: "PHP",
        previous_quotation_id: previous?.id ?? null,
        created_by: actor,
      })
      .execute();
  }

  const oldItems = basis.draft
    ? await trx
        .selectFrom("event_days_quotations_items")
        .selectAll()
        .where("quotation_id", "=", id)
        .execute()
    : [];

  const oldItemsById = new Map(oldItems.map((row) => [row.id, row]));

  const draftItems = input.items.map((item) => {
    const row = oldItemsById.get(item.id);
    const existing =
      row &&
      row.item_type === item.type &&
      row.package_id === item.packageId &&
      row.venue_id === item.venueId &&
      row.service_id === item.serviceId &&
      row.part === (catalogItem(item) ? (item.part ?? "base") : null) &&
      row.addon_id === (item.addonId ?? null)
        ? row
        : undefined;

    return { item, id: existing?.id ?? randomUUID(), existing };
  });

  const inherited = new Map(
    (basis.latestDelivered?.items ?? []).map(({ id, type }) => [id, type]),
  );

  for (const row of basis.agreed?.itemRows ?? [])
    inherited.set(row.id, row.item_type);

  const origins = new Map<string, string>();
  const inputIds = new Map<string, string>();

  for (const { item, id, existing } of draftItems) {
    if (!existing || (item.type !== "fee" && item.type !== "discount")) continue;

    const origin = basis.draftAdjustmentOrigins?.[id];
    const inputId = basis.draftAdjustmentInputIds?.[id];

    if (origin) origins.set(id, origin);

    if (inputId) inputIds.set(id, inputId);
  }

  const usedOrigins = new Set(origins.values());
  const usedInputIds = new Set(inputIds.values());

  for (const { item, id, existing } of draftItems) {
    if (existing || (item.type !== "fee" && item.type !== "discount")) continue;

    if (!usedInputIds.has(item.id)) {
      inputIds.set(id, item.id);
      usedInputIds.add(item.id);
    }

    if (inherited.get(item.id) !== item.type || usedOrigins.has(item.id))
      continue;

    origins.set(id, item.id);
    usedOrigins.add(item.id);
  }

  const adjustmentOrigins = origins.size
    ? Object.fromEntries(origins)
    : undefined;
  const adjustmentInputIds = inputIds.size
    ? Object.fromEntries(inputIds)
    : undefined;

  const snapshot = basis.legacyDraftSnapshot ?? {
    eventDate: basis.day.event_date_text,
    guestCount: basis.day.guest_count,
    setup: basis.day.setup,
    venue:
      basis.day.venue_kind === "customer_provided"
        ? {
            venueKind: "customer_provided",
            venueName: basis.day.customer_venue_name?.trim() ?? "",
            address: basis.day.customer_venue_address?.trim() ?? "",
          }
        : basis.day.venue_kind === "help_requested"
          ? { venueKind: "help_requested" }
          : basis.venue &&
              (basis.day.venue_kind === "included" ||
                basis.day.venue_kind === "separate")
            ? { venueKind: basis.day.venue_kind, venueName: basis.venue.name }
            : { venueKind: "none" },
    startsAt: basis.day.starts_at?.toISOString() ?? null,
    endsAt: basis.day.ends_at?.toISOString() ?? null,
    linePricingVersion: 1,
    scopeRevision: basis.scopeRevision,
    materialScopeRevision: basis.materialScopeRevision,
    pricingRevision: basis.pricingRevision,
    extraChoices: basis.extraChoices,
    extraQuantities: Object.fromEntries(
      basis.catalogItems
        .filter(isExtra)
        .map((item) => [quotationItemKey(item), item.quantity]),
    ),
    servicePricing: Object.fromEntries(
      basis.pricedServices.flatMap((service) => {
        const lines = input.items.filter(
          (item) => item.serviceId === service.id,
        );

        if (!lines.length) return [];

        const key = `service:${service.id}`;
        const previous = basis.agreedSnapshot?.servicePricing?.[key];

        const agreedLines = basis.currentAgreedItems.filter(
          (item) => item.serviceId === service.id,
        );

        const retainsAgreedPrice =
          agreedLines.length === lines.length &&
          lines.every((item) =>
            agreedLines.some(
              (line) =>
                quotationItemKey(line) === quotationItemKey(item) &&
                line.fixedPriceMinor === item.fixedPriceMinor &&
                line.quantity === item.quantity &&
                line.unitPriceMinor === item.unitPriceMinor,
            ),
          );

        return [
          [
            key,
            previous && retainsAgreedPrice
              ? previous
              : serviceBreakdown(
                  service,
                  lines,
                  basis.day.guest_count,
                  includesService(basis.pricedPackage, service.id),
                ),
          ],
        ];
      }),
    ),
  };

  const daySnapshot = JSON.stringify({
    ...snapshot,
    adjustmentOrigins,
    adjustmentInputIds,
  });

  if (basis.draft) {
    await trx
      .updateTable("event_days_quotations")
      .set({
        revision_reason: input.revisionReason,
        reviewed_at: input.reviewed ? new Date() : null,
        day_snapshot: daySnapshot,
        updated_at: sql<Date>`greatest(clock_timestamp(), updated_at + interval '1 microsecond')`,
      })
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    await trx
      .deleteFrom("event_days_quotations_items")
      .where("quotation_id", "=", id)
      .execute();
  } else {
    await trx
      .insertInto("event_days_quotations")
      .values({
        id,
        event_day_id: basis.day.id,
        booking_quotation_id: header.id,
        revision_reason: input.revisionReason,
        reviewed_at: input.reviewed ? new Date() : null,
        day_snapshot: daySnapshot,
        updated_at: sql<Date>`clock_timestamp()`,
      })
      .execute();
  }

  await trx
    .updateTable("booking_quotations")
    .set({ updated_at: new Date() })
    .where("id", "=", header.id)
    .execute();

  const canonical = new Map(
    basis.items
      .filter(catalogItem)
      .map((item) => [quotationItemKey(item), item]),
  );

  if (input.items.length)
    await trx
      .insertInto("event_days_quotations_items")
      .values(
        draftItems.map(({ item, id: itemId }) => {
          const key = quotationItemKey(item);
          const original = canonical.get(key);

          // A retained base can explicitly be changed to the current catalog price.
          const priced =
            original?.fixedPriceMinor === item.fixedPriceMinor &&
            original?.totalHours === item.totalHours
              ? original
              : basis.catalogItems.find(
                  (line) => quotationItemKey(line) === key,
                );

          return {
            ...quotationItemValues({
              ...item,
              name: original?.name ?? item.name,
              description: original ? original.description : item.description,
              quantity: item.quantity ?? priced?.quantity ?? 1,
              unitPriceMinor: catalogItem(item)
                ? (item.unitPriceMinor ??
                  priced?.unitPriceMinor ??
                  item.fixedPriceMinor)
                : item.fixedPriceMinor,
            }),
            id: itemId,
            quotation_id: id,
            ...quotationItemVersionValues(basis, item),
          };
        }),
      )
      .execute();

  const saved = await trx
    .selectFrom("event_days_quotations")
    .select(utcTimestampSql("updated_at").as("revision_timestamp"))
    .where("id", "=", id)
    .executeTakeFirstOrThrow();

  return {
    id,
    version: header.version,
    revision: draftRevision(id, saved.revision_timestamp),
    adjustmentOrigins,
    adjustmentInputIds,
  };
}

export function quotationItemVersionValues(
  basis: Pick<DailyBasis, "versionIds">,
  item: QuotationItemInput,
) {
  return {
    package_version_id: item.packageId
      ? (basis.versionIds.package.get(item.packageId) ?? null)
      : null,
    venue_version_id: item.venueId
      ? (basis.versionIds.venue.get(item.venueId) ?? null)
      : null,
    service_version_id: item.serviceId
      ? (basis.versionIds.services.get(item.serviceId) ?? null)
      : null,
  };
}

export function quotationItemValues(item: QuotationItemInput) {
  if (item.fixedPriceMinor === null)
    throw new Error("Cannot persist an unpriced quotation line");

  return {
    item_type: item.type,
    package_id: item.packageId,
    venue_id: item.venueId,
    service_id: item.serviceId,
    name: item.name,
    description: item.description,
    part: catalogItem(item) ? (item.part ?? "base") : null,
    addon_id: item.addonId ?? null,
    quantity: String(item.quantity ?? 1),
    unit_price_minor: String(item.unitPriceMinor ?? item.fixedPriceMinor),
    fixed_price_minor: String(item.fixedPriceMinor),
    total_hours: item.totalHours === null ? null : String(item.totalHours),
    sort_order: item.sortOrder,
  };
}

export function validateSendItems(items: QuotationItemInput[]) {
  let total = 0n;

  if (!items.length) return "Add at least one item to the quotation";

  for (const item of items) {
    const amount = quotationItemAmount(item);

    if (amount === null)
      return `Set valid pricing and whole hours for ${item.name}`;

    total += BigInt(amount) * (item.type === "discount" ? -1n : 1n);
  }

  if (total < 0n || total > BigInt(Number.MAX_SAFE_INTEGER))
    return "Quotation total is outside the supported range";

  return null;
}
