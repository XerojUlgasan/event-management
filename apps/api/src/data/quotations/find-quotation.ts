import type {
  QuotationItem,
  QuotationItemInput,
} from "@event-management/contracts/quotations";
import { sql, type Selectable } from "kysely";
import type { EventDaysQuotationsItems } from "../../db/types.js";
import { utcTimestampSql } from "../../utils/sql-page.js";
import type { Database } from "./quotation-revision.js";

/** Convert PostgreSQL bigint/numeric values only when exactly representable. */
function safeInteger(value: string | number | bigint | null): number | null {
  if (value === null) return null;

  const converted = Number(value);

  if (!Number.isSafeInteger(converted) || converted < 0)
    throw new Error("Stored quotation value is outside the supported range");

  return converted;
}

export function quotationItemAmount(item: QuotationItemInput): number | null {
  const fixed = item.fixedPriceMinor;

  if (fixed === null) return null;

  // Total hours describe a service line only. Its amount is already priced.
  if (item.type !== "service" && item.totalHours !== null) return null;

  return fixed;
}

export function mapQuotationLineFields(
  row: Selectable<EventDaysQuotationsItems>,
) {
  const legacyBase =
    row.part === null &&
    row.item_type !== "fee" &&
    row.item_type !== "discount";

  return {
    part: legacyBase ? "base" : row.part,
    addonId: row.addon_id,
    quantity: Number(row.quantity),
    unitPriceMinor: safeInteger(
      legacyBase
        ? (row.unit_price_minor ?? row.fixed_price_minor)
        : row.unit_price_minor,
    ),
  };
}

export function mapQuotationItem(
  row: Selectable<EventDaysQuotationsItems>,
): QuotationItem {
  const item = {
    id: row.id,
    type: row.item_type,
    packageId: row.package_id,
    venueId: row.venue_id,
    serviceId: row.service_id,
    name: row.name,
    description: row.description,
    ...mapQuotationLineFields(row),
    fixedPriceMinor: safeInteger(row.fixed_price_minor)!,
    totalHours: safeInteger(row.total_hours),
    sortOrder: row.sort_order,
  } as QuotationItemInput;
  const amountMinor = quotationItemAmount(item);

  if (amountMinor === null)
    throw new Error("Stored quotation item has invalid pricing");

  return {
    ...item,
    fixedPriceMinor: item.fixedPriceMinor!,
    amountMinor,
  } as QuotationItem;
}

export async function findQuoteData(db: Database, id: string) {
  const row = await db
    .selectFrom("event_days_quotations as q")
    .innerJoin("event_days as d", "d.id", "q.event_day_id")
    .innerJoin("booking_quotations as bq", "bq.id", "q.booking_quotation_id")
    .selectAll("q")
    .select([
      "d.booking_request_id",
      "bq.version",
      "bq.currency",
      "bq.customer_response",
      "bq.withdrawn_at",
      "bq.status",
      "bq.previous_quotation_id",
      "bq.created_at",
      "bq.sent_at",
      "bq.superseded_at",
      utcTimestampSql("bq.updated_at").as("revision"),
    ])
    .where("q.id", "=", id)
    .where("bq.status", "in", ["sent", "superseded", "outdated"])
    .executeTakeFirst();

  if (!row) return undefined;

  const itemRows = await db
    .selectFrom("event_days_quotations_items")
    .selectAll()
    .where("quotation_id", "=", id)
    .orderBy("sort_order")
    .orderBy("id")
    .execute();
  const items = itemRows.map(mapQuotationItem);

  const total = items.reduce(
    (sum, item) =>
      sum + BigInt(item.amountMinor) * (item.type === "discount" ? -1n : 1n),
    0n,
  );

  if (total < 0n || total > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Stored quotation total is outside the supported range");

  return { ...row, items, itemRows, total_amount_minor: Number(total) };
}

export async function findLatestDeliveredQuotation(
  db: Database,
  eventDayId: string,
) {
  const row = await db
    .selectFrom("event_days_quotations as q")
    .innerJoin("booking_quotations as bq", "bq.id", "q.booking_quotation_id")
    .select("q.id")
    .where("q.event_day_id", "=", eventDayId)
    .where("bq.status", "in", ["sent", "outdated"])
    .orderBy("bq.version", "desc")
    .executeTakeFirst();

  return row ? findQuoteData(db, row.id) : undefined;
}

export async function findAgreedQuotation(db: Database, eventDayId: string) {
  // Stop at the nearest brief. Older moves are relevant only until a
  // replacement has been confirmed against a new quotation.
  const {
    rows: [brief],
  } = await sql<{ quotation_id: string; day_ids: string[] }>`
    with recursive lineage as (
      select id, booking_request_id, array[id] as day_ids
      from event_days where id = ${eventDayId}::uuid
      union all
      select previous.id, previous.booking_request_id, lineage.day_ids || previous.id
      from lineage join event_days previous
        on previous.replacement_event_day_id = lineage.id
        and previous.booking_request_id = lineage.booking_request_id
        and previous.status = 'moved'
      where not previous.id = any(lineage.day_ids)
        and not exists (select from inquiry_event_briefs where event_day_id = lineage.id)
    )
    select brief.quotation_id, lineage.day_ids
    from lineage join inquiry_event_briefs brief on brief.event_day_id = lineage.id
    order by cardinality(lineage.day_ids), brief.confirmed_at desc, brief.id desc
    limit 1
  `.execute(db);

  if (!brief) return undefined;

  const quote = await findQuoteData(db, brief.quotation_id);

  return quote && { ...quote, dayIds: brief.day_ids };
}

export async function findRetainedQuotationSelections(
  db: Database,
  dayIds: string[],
) {
  const {
    rows: [selections],
  } = await sql<{
    package_id: string | null;
    venue_id: string | null;
    service_ids: string[];
    service_choices_unchanged_ids: string[];
    package_choices_unchanged: boolean;
    venue_choices_unchanged: boolean;
    legacy_package_id: string | null;
    legacy_venue_id: string | null;
  }>`
    select (
      select package_id from event_days_package where event_day_id = any(${dayIds}::uuid[])
      group by package_id, package_version_id having count(*) = ${dayIds.length}
    ) as package_id, (
      select venue_id from event_days_venue where event_day_id = any(${dayIds}::uuid[])
      group by venue_id, venue_version_id having count(*) = ${dayIds.length}
    ) as venue_id, array(
      select service.service_id
      from event_days_services service
      where service.event_day_id = any(${dayIds}::uuid[])
      group by service.service_id, service.service_version_id, service.requested_hours, service.requested_pax, service.notes
      having count(*) = ${dayIds.length}
    ) as service_ids, array(
      select service.service_id
      from event_days_services service
      where service.event_day_id = any(${dayIds}::uuid[])
      group by service.service_id, service.service_version_id, service.requested_hours, service.requested_pax, service.notes, (
        select jsonb_agg(choice order by choice->>'addonId')
        from jsonb_array_elements(service.addon_quantities) as choice
      )
      having count(*) = ${dayIds.length}
    ) as service_choices_unchanged_ids,
    exists (
      select 1 from event_days_package p join event_days d on d.id = p.event_day_id
      where p.event_day_id = any(${dayIds}::uuid[])
      group by p.package_id, p.package_version_id, d.guest_count, (
        select jsonb_agg(choice order by choice->>'addonId')
        from jsonb_array_elements(p.addon_quantities) as choice
      )
      having count(*) = ${dayIds.length}
    ) as package_choices_unchanged,
    exists (
      select 1 from event_days_venue v
      where v.event_day_id = any(${dayIds}::uuid[])
      group by v.venue_id, v.venue_version_id, v.excess_minutes
      having count(*) = ${dayIds.length}
    ) as venue_choices_unchanged, (
      select package_id from event_days_package where event_day_id = any(${dayIds}::uuid[])
      group by package_id, package_version_id, notes having count(*) = ${dayIds.length}
    ) as legacy_package_id, (
      select venue_id from event_days_venue where event_day_id = any(${dayIds}::uuid[])
      group by venue_id, venue_version_id, notes having count(*) = ${dayIds.length}
    ) as legacy_venue_id
  `.execute(db);

  return selections!;
}

export async function hasPendingQuotationReviews(
  db: Database,
  quotationId: string,
) {
  return Boolean(
    await db
      .selectFrom("event_days_quotation_reviews")
      .select("id")
      .where("quotation_id", "=", quotationId)
      .where("status", "=", "pending")
      .executeTakeFirst(),
  );
}

export const findQuoteSendAuditData = (db: Database, requestId: string) =>
  db
    .selectFrom("audit_events")
    .select([
      "action",
      "entity_type",
      "entity_id",
      "organizer_id",
      "actor_id",
      "metadata",
    ])
    .where("id", "=", requestId)
    .executeTakeFirst();
