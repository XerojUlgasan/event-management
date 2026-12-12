import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import {
  catalogTextMatch,
  keysetPredicate,
  utcTimestampSql,
} from "../../utils/sql-page.js";
import type {
  CatalogListOptions,
  CatalogPosition,
} from "../../utils/catalog-pagination.js";

type Database = Kysely<DB> | Transaction<DB>;

export function listPublicServicesPageData(
  db: Database,
  options: CatalogListOptions,
  position?: CatalogPosition,
  bookingOrganizerId?: string,
) {
  let query = db
    .selectFrom("services")
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers")
          .select("organizers.id")
          .whereRef("organizers.id", "=", "services.organizer_id")
          .where("organizers.published_at", "is not", null),
      ),
    )
    .selectAll()
    .select(utcTimestampSql("published_at").as("page_sort"));

  query = query.where("archived_at", "is", null);

  if (bookingOrganizerId)
    query = query
      .where("organizer_id", "=", bookingOrganizerId)
      .where("hourly_rate_pesos", "is not", null);

  if (options.search) query = query.where(catalogTextMatch(options.search));

  if (options.pricingType === "fixed")
    query = query.where("fixed_price_pesos", "is not", null);

  if (options.pricingType === "hourly")
    query = query.where("fixed_price_pesos", "is", null);

  const priceColumn =
    options.pricingType === "fixed" ? "fixed_price_pesos" : "hourly_rate_pesos";

  if (options.minPricePesos !== undefined)
    query = query.where(priceColumn, ">=", options.minPricePesos);

  if (options.maxPricePesos !== undefined)
    query = query.where(priceColumn, "<=", options.maxPricePesos);

  if (options.eventType !== undefined)
    query = query.where("event_type", "=", options.eventType);

  if (position)
    query = query.where(
      keysetPredicate("published_at", "id", position.sort, position.id, "<"),
    );

  return query
    .orderBy("published_at", "desc")
    .orderBy("id", "desc")
    .limit(options.limit + 1)
    .execute();
}
