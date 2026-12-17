import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export async function hasCatalogListingReferenceData(
  db: Kysely<DB> | Transaction<DB>,
  listing: { kind: "package" | "service"; id: string },
) {
  const field = listing.kind === "package" ? "packageId" : "serviceId";
  const ref = sql<boolean>`canvas @> jsonb_build_array(jsonb_build_object('widgets', jsonb_build_array(jsonb_build_object(${sql.lit(field)}, ${listing.id}::text))))`;

  const [packageRef, serviceRef, dayRef, quoteRef] = await Promise.all([
    db.selectFrom("packages").select("id").where(ref).executeTakeFirst(),
    db.selectFrom("services").select("id").where(ref).executeTakeFirst(),
    listing.kind === "service"
      ? db
          .selectFrom("event_days_services")
          .select("event_day_id")
          .where("service_id", "=", listing.id)
          .limit(1)
          .executeTakeFirst()
      : db
          .selectFrom("event_days_package")
          .select("event_day_id")
          .where("package_id", "=", listing.id)
          .limit(1)
          .executeTakeFirst(),
    db
      .selectFrom("event_days_quotations_items")
      .select("id")
      .where(
        listing.kind === "package" ? "package_id" : "service_id",
        "=",
        listing.id,
      )
      .limit(1)
      .executeTakeFirst(),
  ]);

  return Boolean(packageRef || serviceRef || dayRef || quoteRef);
}
