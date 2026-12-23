import type {
  QuotationItem,
  QuotationItemInput,
} from "@event-management/contracts/quotations";
import type { Selectable } from "kysely";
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

  if (item.type !== "service") {
    if (
      item.includedHours !== null ||
      item.hourlyRateMinor !== null ||
      item.totalHours !== null
    )
      return null;

    return fixed;
  }

  if (
    (item.hourlyRateMinor !== null || item.includedHours !== null) &&
    item.totalHours === null
  )
    return null;

  if (
    item.includedHours !== null &&
    item.hourlyRateMinor === null &&
    item.totalHours !== null &&
    item.totalHours > item.includedHours
  )
    return null;

  const extra = Math.max(0, (item.totalHours ?? 0) - (item.includedHours ?? 0));
  const total =
    BigInt(fixed) + BigInt(extra) * BigInt(item.hourlyRateMinor ?? 0);

  return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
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
    fixedPriceMinor: safeInteger(row.fixed_price_minor)!,
    includedHours: safeInteger(row.included_hours),
    hourlyRateMinor: safeInteger(row.hourly_rate_minor),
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
      "bq.terms",
      "bq.previous_quotation_id",
      "bq.created_at",
      "bq.sent_at",
      "bq.superseded_at",
      utcTimestampSql("bq.updated_at").as("revision"),
    ])
    .where("q.id", "=", id)
    .where("bq.status", "in", ["sent", "superseded", "expired"])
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

  return { ...row, items, total_amount_minor: Number(total) };
}

export async function findLatestSentQuotation(
  db: Database,
  eventDayId: string,
) {
  const row = await db
    .selectFrom("event_days_quotations as q")
    .innerJoin("booking_quotations as bq", "bq.id", "q.booking_quotation_id")
    .select("q.id")
    .where("q.event_day_id", "=", eventDayId)
    .where("bq.status", "=", "sent")
    .executeTakeFirst();

  return row ? findQuoteData(db, row.id) : undefined;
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
