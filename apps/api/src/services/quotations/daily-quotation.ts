import { createHash, randomUUID } from "node:crypto";
import { pesosToCentavos } from "@event-management/contracts/money";
import type {
  QuotationItemInput,
  SaveQuotationDraftInput,
} from "@event-management/contracts/quotations";
import {
  calculateServiceTotalMinor,
  packageContentsSchema,
  type ServiceRateUnit,
} from "@event-management/contracts/catalog-service-terms";
import { sql, type Transaction } from "kysely";
import { activeOrganizerManager } from "../../data/auth/can-admin-access-organizer.js";
import {
  findAgreedQuotation,
  findLatestDeliveredQuotation,
  findRetainedQuotationSelections,
  quotationItemAmount,
} from "../../data/quotations/find-quotation.js";
import type { Database } from "../../data/quotations/quotation-revision.js";
import type { DB } from "../../db/types.js";
import { utcTimestampSql } from "../../utils/sql-page.js";
import { serviceError } from "../../utils/service-result.js";

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function draftRevision(id: string, updatedAt: string) {
  const digest = hash([id, updatedAt]);

  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

const money = (value: number | null) =>
  value === null ? null : pesosToCentavos(value);

const minor = (value: string | null) => (value === null ? null : BigInt(value));

type ServiceBreakdown = {
  pricingMode: string;
  basePriceMinor: number;
  pax: number | null;
  minutes: number | null;
  includedPax: number | null;
  includedMinutes: number | null;
  extraPax: number;
  extraHours: number;
  extraPaxRateMinor: number | null;
  extraHourRateMinor: number | null;
  amountMinor: number;
  /** Present for `rate` lines, where `basePriceMinor` is the rate. */
  rateUnit?: ServiceRateUnit;
  billedPax?: number | null;
};

type ServiceLinePricing =
  | { ok: true; amountMinor: number; breakdown: ServiceBreakdown }
  | { ok: false; message: string };

function serviceLinePricing(
  service: {
    name: string;
    pricing_mode: string;
    base_price_minor: string;
    included_pax: number | null;
    included_minutes: number | null;
    extra_pax_rate_minor: string | null;
    extra_hour_rate_minor: string | null;
    maximum_pax: number | null;
    maximum_minutes: number | null;
    minimum_pax: number | null;
    rate_unit: string | null;
  },
  pax: number | null,
  minutes: number | null,
): ServiceLinePricing {
  const basePriceMinor = BigInt(service.base_price_minor);
  const extraPaxRateMinor = minor(service.extra_pax_rate_minor);
  const extraHourRateMinor = minor(service.extra_hour_rate_minor);

  if (service.pricing_mode === "fixed") {
    if (
      service.maximum_pax !== null &&
      pax !== null &&
      pax > service.maximum_pax
    )
      return {
        ok: false,
        message: `${service.name} exceeds the maximum of ${service.maximum_pax} pax`,
      };

    if (
      service.maximum_minutes !== null &&
      minutes !== null &&
      minutes > service.maximum_minutes
    )
      return {
        ok: false,
        message: `${service.name} exceeds the maximum of ${service.maximum_minutes} minutes`,
      };

    if (basePriceMinor > BigInt(Number.MAX_SAFE_INTEGER))
      return {
        ok: false,
        message: `${service.name} is priced outside the supported range`,
      };

    return {
      ok: true,
      amountMinor: Number(basePriceMinor),
      breakdown: {
        pricingMode: "fixed",
        basePriceMinor: Number(basePriceMinor),
        pax,
        minutes,
        includedPax: null,
        includedMinutes: null,
        extraPax: 0,
        extraHours: 0,
        extraPaxRateMinor: null,
        extraHourRateMinor: null,
        amountMinor: Number(basePriceMinor),
      },
    };
  }

  const rateUnit = service.rate_unit as ServiceRateUnit | null;
  const result = calculateServiceTotalMinor({
    pricingMode: service.pricing_mode as "base_excess" | "rate",
    rateUnit,
    minimumPax: service.minimum_pax,
    basePriceMinor,
    pax,
    minutes,
    includedPax: service.included_pax,
    includedMinutes: service.included_minutes,
    extraPaxRateMinor,
    extraHourRateMinor,
    maximumPax: service.maximum_pax,
    maximumMinutes: service.maximum_minutes,
  });

  if (!result.ok) {
    const messages = {
      missing_rate: `${service.name} is missing an excess rate`,
      missing_rate_unit: `${service.name} is missing a rate unit`,
      missing_pax: `${service.name} is priced per pax. Set the guest count first`,
      missing_minutes: `${service.name} is priced per hour. Set the requested hours first`,
      max_pax_exceeded: `${service.name} exceeds the maximum of ${service.maximum_pax} pax`,
      max_minutes_exceeded: `${service.name} exceeds the maximum of ${service.maximum_minutes} minutes`,
    };

    return { ok: false, message: messages[result.reason] };
  }

  if (result.totalMinor > BigInt(Number.MAX_SAFE_INTEGER))
    return {
      ok: false,
      message: `${service.name} is priced outside the supported range`,
    };

  const amountMinor = Number(result.totalMinor);

  return {
    ok: true,
    amountMinor,
    breakdown: {
      pricingMode: service.pricing_mode,
      ...(service.pricing_mode === "rate" && rateUnit
        ? { rateUnit, billedPax: result.billedPax }
        : {}),
      basePriceMinor: Number(basePriceMinor),
      pax,
      minutes,
      includedPax:
        service.pricing_mode === "rate" ? null : service.included_pax,
      includedMinutes:
        service.pricing_mode === "rate" ? null : service.included_minutes,
      extraPax: result.extraPax,
      extraHours: result.extraHours,
      extraPaxRateMinor:
        service.pricing_mode === "rate" || extraPaxRateMinor === null
          ? null
          : Number(extraPaxRateMinor),
      extraHourRateMinor:
        service.pricing_mode === "rate" || extraHourRateMinor === null
          ? null
          : Number(extraHourRateMinor),
      amountMinor,
    },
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
  return `${item.type}:${item.packageId ?? item.venueId ?? item.serviceId ?? ""}`;
}

function inheritedQuotationItems(
  agreed: QuotationItemInput[],
  catalog: QuotationItemInput[],
  retained: Awaited<ReturnType<typeof findRetainedQuotationSelections>>,
) {
  const catalogKeys = new Set(catalog.map(quotationItemKey));
  const originalKeys = new Set(agreed.map(quotationItemKey));
  const retainedServices = new Set(retained.service_ids);

  const carried = agreed.filter((item) => {
    switch (item.type) {
      case "package":
        return item.packageId === retained.package_id;
      case "venue":
        return item.venueId === retained.venue_id;
      case "service":
        return (
          retainedServices.has(item.serviceId) &&
          (retained.package_id !== null ||
            catalogKeys.has(quotationItemKey(item)))
        );
      case "fee":
      case "discount":
        return true;
    }
  });

  const carriedKeys = new Set(carried.map(quotationItemKey));

  if (retained.package_id)
    for (const serviceId of retainedServices) {
      const key = `service:${serviceId}`;

      // An unchanged service with no agreed line was covered by the package.
      if (!originalKeys.has(key)) carriedKeys.add(key);
    }

  const added = catalog.filter(
    (item) => !carriedKeys.has(quotationItemKey(item)),
  );

  return {
    items: [...carried, ...added].map((item, sortOrder) => ({
      ...item,
      sortOrder,
    })),
    carriedKeys,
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
    .selectAll("p")
    .select(["sel.notes as selection_notes", "sel.added_by"])
    .where("sel.event_day_id", "=", dayId)
    .where("p.organizer_id", "=", day.organizer_id);
  let venueQuery = db
    .selectFrom("event_days_venue as sel")
    .innerJoin("venues as v", "v.id", "sel.venue_id")
    .selectAll("v")
    .select(["sel.notes as selection_notes", "sel.added_by"])
    .where("sel.event_day_id", "=", dayId)
    .where("v.organizer_id", "=", day.organizer_id);
  let serviceQuery = db
    .selectFrom("event_days_services as sel")
    .innerJoin("services as s", "s.id", "sel.service_id")
    .selectAll("s")
    .select([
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
  const contents = pkg ? packageContentsSchema.safeParse(pkg.contents) : null;

  const included = new Set(
    (contents?.success ? contents.data.inclusions : []).flatMap((item) =>
      item.type === "service" ? [item.service_id.toLowerCase()] : [],
    ),
  );

  const serviceLines = new Map<string, ServiceLinePricing>();
  const items: QuotationItemInput[] = [];
  const empty = {
    packageId: null,
    venueId: null,
    serviceId: null,
    totalHours: null,
  };

  if (pkg)
    items.push({
      ...empty,
      id: randomUUID(),
      type: "package",
      packageId: pkg.id,
      name: pkg.name,
      description: pkg.description || null,
      fixedPriceMinor: money(pkg.price),
      sortOrder: items.length,
    });

  if (venue)
    items.push({
      ...empty,
      id: randomUUID(),
      type: "venue",
      venueId: venue.id,
      name: venue.name,
      description: venue.description || null,
      fixedPriceMinor: money(venue.fixed_price_pesos),
      sortOrder: items.length,
    });

  for (const service of services) {
    if (included.has(service.id)) continue;

    const pax = service.requested_pax ?? day.guest_count;
    const minutes =
      service.requested_hours === null
        ? null
        : Math.round(Number(service.requested_hours) * 60);
    const line = serviceLinePricing(service, pax, minutes);
    serviceLines.set(service.id, line);
    const hours =
      service.requested_hours === null ? null : Number(service.requested_hours);
    items.push({
      ...empty,
      id: randomUUID(),
      type: "service",
      serviceId: service.id,
      name: service.name,
      description: service.description || null,
      fixedPriceMinor: line.ok ? line.amountMinor : null,
      totalHours:
        hours !== null && Number.isInteger(hours) && hours > 0 ? hours : null,
      sortOrder: items.length,
    });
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
    },
    package: pkg && [pkg.id, pkg.added_by, pkg.selection_notes],
    venue: venue && [venue.id, venue.added_by, venue.selection_notes],
    services: services.map((s) => [
      s.id,
      s.requested_hours,
      s.requested_pax,
      s.added_by,
      s.selection_notes,
    ]),
  };

  const latestDelivered = await findLatestDeliveredQuotation(db, dayId);
  const agreed =
    day.status === "scheduled"
      ? await findAgreedQuotation(db, dayId)
      : undefined;

  const agreedItems =
    agreed?.items.map(({ amountMinor: _amountMinor, ...item }) => item) ?? [];

  const inherited =
    agreed && agreed.event_day_id !== dayId
      ? inheritedQuotationItems(
          agreedItems,
          items,
          await findRetainedQuotationSelections(db, agreed.dayIds),
        )
      : undefined;
  const carriedKeys =
    inherited?.carriedKeys ?? new Set(agreedItems.map(quotationItemKey));

  const archivedKeys = new Set([
    ...(pkg?.archived_at ? [`package:${pkg.id}`] : []),
    ...(venue?.archived_at ? [`venue:${venue.id}`] : []),
    ...services
      .filter((service) => service.archived_at)
      .map((service) => `service:${service.id}`),
  ]);

  const pricing = {
    package: pkg &&
      !carriedKeys.has(`package:${pkg.id}`) && [
        pkg.id,
        pkg.updated_at,
        pkg.price,
        pkg.contents,
        pkg.duration_minutes,
        pkg.default_down_payment_minor,
        pkg.venue_id,
        pkg.venue_is_optional,
        pkg.archived_at,
      ],
    venue: venue &&
      !carriedKeys.has(`venue:${venue.id}`) && [
        venue.id,
        venue.updated_at,
        venue.fixed_price_pesos,
        venue.archived_at,
      ],
    services: services
      .filter((s) => !carriedKeys.has(`service:${s.id}`))
      .map((s) => [
        s.id,
        s.updated_at,
        s.pricing_mode,
        s.base_price_minor,
        s.included_pax,
        s.included_minutes,
        s.extra_pax_rate_minor,
        s.extra_hour_rate_minor,
        s.maximum_pax,
        s.maximum_minutes,
        s.rate_unit,
        s.minimum_pax,
        s.archived_at,
      ]),
  };

  const draft = await db
    .selectFrom("event_days_quotations as q")
    .innerJoin("booking_quotations as bq", "bq.id", "q.booking_quotation_id")
    .selectAll("q")
    .select([
      "bq.version",
      "bq.terms",
      utcTimestampSql("q.updated_at").as("revision_timestamp"),
    ])
    .where("q.event_day_id", "=", dayId)
    .where("bq.status", "=", "draft")
    .executeTakeFirst();

  return {
    day,
    items: inherited?.items ?? (agreed ? agreedItems : items),
    carriedKeys,
    archivedKeys,
    catalogItems: items,
    serviceLines,
    agreed,
    offer: latestDelivered?.status === "sent" ? latestDelivered : undefined,
    latestDelivered,
    draft,
    scopeRevision: hash(scope),
    pricingRevision: hash(
      agreed
        ? {
            agreed: agreed.id,
            ...(inherited && { pricing, added: inherited.addedKeys }),
          }
        : pricing,
    ),
  };
}

export type DailyBasis = NonNullable<Awaited<ReturnType<typeof dailyBasis>>>;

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
  if (
    basis.agreed?.event_day_id !== basis.day.id &&
    [...basis.archivedKeys].some((key) => !basis.carriedKeys.has(key))
  )
    return serviceError("A selected catalog item is unavailable", 409);

  const key = quotationItemKey;

  const catalogLine = (item: QuotationItemInput) =>
    item.type === "package" || item.type === "venue" || item.type === "service";

  const selected = basis.items.filter(catalogLine).map(key).sort();
  const supplied = items.filter(catalogLine).map(key).sort();

  if (JSON.stringify(selected) !== JSON.stringify(supplied))
    return serviceError(
      "Quotation items must match the selected event day",
      400,
    );

  for (const item of items) {
    if (item.fixedPriceMinor === null)
      return serviceError(
        `Set a fixed price for ${item.name} before saving`,
        400,
      );

    if (!catalogLine(item)) continue;

    const original = basis.items.find(
      (selected) => key(selected) === key(item),
    );

    const matches = (line: QuotationItemInput | undefined) =>
      line?.fixedPriceMinor === item.fixedPriceMinor &&
      line?.totalHours === item.totalHours;

    if (matches(original)) continue;

    if (basis.carriedKeys.has(key(item))) {
      const current = basis.catalogItems.find(
        (selected) => key(selected) === key(item),
      );

      if (!basis.archivedKeys.has(key(item)) && matches(current)) continue;
    } else if (item.type === "service") {
      const line = basis.serviceLines.get(item.serviceId);

      if (line && !line.ok) return serviceError(line.message, 400);
    }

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
        terms: input.terms,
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

  const snapshot = {
    eventDate: basis.day.event_date_text,
    guestCount: basis.day.guest_count,
    setup: basis.day.setup,
    startsAt: basis.day.starts_at?.toISOString() ?? null,
    endsAt: basis.day.ends_at?.toISOString() ?? null,
    scopeRevision: basis.scopeRevision,
    pricingRevision: basis.pricingRevision,
    servicePricing: Object.fromEntries(
      input.items.flatMap((item) => {
        if (item.type !== "service") return [];

        const key = quotationItemKey(item);

        const retainsAgreedPrice =
          basis.carriedKeys.has(key) &&
          basis.agreed?.items.some(
            (line) =>
              line.serviceId === item.serviceId &&
              line.fixedPriceMinor === item.fixedPriceMinor &&
              line.totalHours === item.totalHours,
          );

        if (retainsAgreedPrice) {
          const pricing = basis.agreed?.day_snapshot as {
            servicePricing?: Record<string, ServiceBreakdown>;
          };

          return pricing.servicePricing?.[key]
            ? [[key, pricing.servicePricing[key]]]
            : [];
        }

        const line = basis.serviceLines.get(item.serviceId);

        return line?.ok ? [[key, line.breakdown]] : [];
      }),
    ),
  };

  if (basis.draft) {
    await trx
      .updateTable("event_days_quotations")
      .set({
        revision_reason: input.revisionReason,
        reviewed_at: input.reviewed ? new Date() : null,
        day_snapshot: JSON.stringify(snapshot),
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
        day_snapshot: JSON.stringify(snapshot),
        updated_at: sql<Date>`clock_timestamp()`,
      })
      .execute();
  }

  await trx
    .updateTable("booking_quotations")
    .set({ terms: input.terms, updated_at: new Date() })
    .where("id", "=", header.id)
    .execute();

  const canonical = new Map(
    basis.items
      .filter((item) => item.type !== "fee" && item.type !== "discount")
      .map((item) => [
        `${item.type}:${item.packageId ?? item.venueId ?? item.serviceId}`,
        item,
      ]),
  );

  if (input.items.length)
    await trx
      .insertInto("event_days_quotations_items")
      .values(
        input.items.map((item) => {
          const original = canonical.get(
            `${item.type}:${item.packageId ?? item.venueId ?? item.serviceId}`,
          );

          const existing = oldItems.find(
            (row) =>
              row.id === item.id &&
              row.item_type === item.type &&
              row.package_id === item.packageId &&
              row.venue_id === item.venueId &&
              row.service_id === item.serviceId,
          );

          return {
            id: existing?.id ?? randomUUID(),
            quotation_id: id,
            item_type: item.type,
            package_id: item.packageId,
            venue_id: item.venueId,
            service_id: item.serviceId,
            name: original?.name ?? item.name,
            description: original ? original.description : item.description,
            fixed_price_minor: String(item.fixedPriceMinor!),
            total_hours:
              item.totalHours === null ? null : String(item.totalHours),
            sort_order: item.sortOrder,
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
