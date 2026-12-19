import { quotationItemAmount } from "@event-management/contracts/quotations";
import { createHash, randomUUID } from "node:crypto";
import { pesosToCentavos } from "@event-management/contracts/money";
import type {
  QuotationItemInput,
  SaveQuotationDraftInput,
} from "@event-management/contracts/quotations";
import { sql, type Transaction } from "kysely";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import { canvasServiceIds } from "@event-management/contracts/catalog-canvas";
import { activeOrganizerManager } from "../../data/auth/can-admin-access-organizer.js";
import { findLatestSentQuotation } from "../../data/quotations/find-quotation.js";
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
  const included = pkg
    ? canvasServiceIds(storedSectionsSchema.parse(pkg.canvas))
    : new Set<string>();
  const items: QuotationItemInput[] = [];
  const empty = {
    packageId: null,
    venueId: null,
    serviceId: null,
    includedHours: null,
    hourlyRateMinor: null,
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

    const hours =
      service.requested_hours === null ? null : Number(service.requested_hours);
    items.push({
      ...empty,
      id: randomUUID(),
      type: "service",
      serviceId: service.id,
      name: service.name,
      description: service.description || null,
      fixedPriceMinor:
        service.fixed_price_pesos === null && service.hourly_rate_pesos !== null
          ? 0
          : money(service.fixed_price_pesos),
      includedHours: service.included_hours,
      hourlyRateMinor: money(service.hourly_rate_pesos),
      totalHours: hours,
      sortOrder: items.length,
    });
  }

  const scope = {
    organizerId: day.organizer_id,
    customerId: day.customer_id,
    day: {
      id: day.id,
      date: day.event_date_text,
      revision: day.revision,
      status: day.status,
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
      s.added_by,
      s.selection_notes,
    ]),
  };

  const pricing = {
    package: pkg && [
      pkg.id,
      pkg.updated_at,
      pkg.price,
      pkg.canvas,
      pkg.archived_at,
    ],
    venue: venue && [
      venue.id,
      venue.updated_at,
      venue.fixed_price_pesos,
      venue.archived_at,
    ],
    services: services.map((s) => [
      s.id,
      s.updated_at,
      s.fixed_price_pesos,
      s.included_hours,
      s.hourly_rate_pesos,
      s.archived_at,
    ]),
  };

  const offer = await findLatestSentQuotation(db, dayId);

  const draft = await db
    .selectFrom("event_days_quotations")
    .selectAll()
    .select(utcTimestampSql("updated_at").as("revision_timestamp"))
    .where("event_day_id", "=", dayId)
    .where("status", "=", "draft")
    .$if(Boolean(offer), (q) => q.where("version", ">", offer!.version))
    .orderBy("version", "desc")
    .executeTakeFirst();

  return {
    day,
    pkg,
    venue,
    services,
    items,
    offer,
    draft,
    scopeRevision: hash(scope),
    pricingRevision: hash(pricing),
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
    ["cancelled", "moved", "scheduled"].includes(basis.day.status)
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

  if (
    basis.pkg?.archived_at ||
    basis.venue?.archived_at ||
    basis.services.some((s) => s.archived_at)
  )
    return serviceError("A selected catalog item is unavailable", 409);

  const key = (i: QuotationItemInput) =>
    `${i.type}:${i.packageId ?? i.venueId ?? i.serviceId ?? ""}`;

  const selected = basis.items.map(key).sort();

  const supplied = input.items
    .filter((i) => i.type !== "fee" && i.type !== "discount")
    .map(key)
    .sort();

  if (JSON.stringify(selected) !== JSON.stringify(supplied))
    return serviceError(
      "Quotation items must match the selected event day",
      400,
    );

  for (const item of input.items) {
    if (
      item.type === "service" &&
      item.totalHours !== null &&
      item.totalHours <= 0
    )
      return serviceError(`Enter positive whole hours for ${item.name}`, 400);

    if (item.fixedPriceMinor === null)
      return serviceError(
        `Set a fixed price for ${item.name} before saving`,
        400,
      );

    const original = basis.items.find(
      (selected) => key(selected) === key(item),
    );

    if (
      original?.fixedPriceMinor === null &&
      item.fixedPriceMinor === 0 &&
      item.hourlyRateMinor === null
    )
      return serviceError(`Set a price for ${item.name} before saving`, 400);

    if (
      item.type !== "service" &&
      (item.includedHours !== null ||
        item.hourlyRateMinor !== null ||
        item.totalHours !== null)
    )
      return serviceError(`Invalid pricing for ${item.name}`, 400);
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
  let version = basis.draft?.version;
  const oldItems = basis.draft
    ? await trx
        .selectFrom("event_days_quotations_items")
        .selectAll()
        .where("quotation_id", "=", id)
        .execute()
    : [];

  if (basis.draft) {
    await trx
      .updateTable("event_days_quotations")
      .set({
        terms: input.terms,
        revision_reason: input.revisionReason,
        updated_at: sql<Date>`greatest(clock_timestamp(), updated_at + interval '1 microsecond')`,
      })
      .where("id", "=", id)
      .where("status", "=", "draft")
      .executeTakeFirstOrThrow();
    await trx
      .deleteFrom("event_days_quotations_items")
      .where("quotation_id", "=", id)
      .execute();
  } else {
    const versionRow = await trx
      .selectFrom("event_days_quotations")
      .select(sql<number>`coalesce(max(version), 0)::int`.as("version"))
      .where("event_day_id", "=", basis.day.id)
      .executeTakeFirstOrThrow();
    version = versionRow.version + 1;
    await trx
      .insertInto("event_days_quotations")
      .values({
        id,
        event_day_id: basis.day.id,
        version,
        status: "draft",
        currency: "PHP",
        terms: input.terms,
        previous_quotation_id: basis.offer?.id ?? null,
        revision_reason: input.revisionReason,
        created_by: actor,
        sent_at: null,
        superseded_at: null,
        updated_at: sql<Date>`clock_timestamp()`,
      })
      .execute();
  }

  const canonical = new Map(
    basis.items.map((item) => [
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
            description: original?.description ?? item.description,
            fixed_price_minor: String(item.fixedPriceMinor!),
            included_hours:
              item.includedHours === null ? null : String(item.includedHours),
            hourly_rate_minor:
              item.hourlyRateMinor === null
                ? null
                : String(item.hourlyRateMinor),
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
    version: version!,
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
