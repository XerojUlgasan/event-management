import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { findAnyServiceContentsReferenceData } from "./structured-catalog-references.js";

export async function hasCatalogListingReferenceData(
  db: Kysely<DB> | Transaction<DB>,
  listing: { kind: "package" | "service"; id: string },
) {
  const [contentsRef, dayRef, quoteRef] = await Promise.all([
    listing.kind === "service"
      ? findAnyServiceContentsReferenceData(db, listing.id)
      : undefined,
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

  return Boolean(contentsRef || dayRef || quoteRef);
}
