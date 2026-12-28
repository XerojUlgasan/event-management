import { publishedActive } from "../organizers/published-active.js";
import { currentCatalog } from "../catalog/catalog-version.js";
import { sql, type Kysely, type Transaction } from "kysely";
import { pesosToCentavos } from "@event-management/contracts/money";
import type { DB } from "../../db/types.js";
import {
  catalogTextMatch,
  keysetPredicate,
  utcTimestampSql,
} from "../../utils/sql-page.js";
import { pricedService } from "./priced-service-filter.js";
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
    .selectFrom(currentCatalog("services", "services"))
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers")
          .select("organizers.id")
          .whereRef("organizers.id", "=", "services.organizer_id")
          .where(publishedActive("organizers")),
      ),
    )
    .selectAll()
    .select(utcTimestampSql("published_at").as("page_sort"));

  query = query.where("archived_at", "is", null).where(pricedService());

  if (bookingOrganizerId)
    query = query.where("organizer_id", "=", bookingOrganizerId);

  if (options.search) query = query.where(catalogTextMatch(options.search));

  if (options.pricingType !== undefined)
    query = query.where("pricing_mode", "=", options.pricingType);

  if (options.minPricePesos !== undefined)
    query = query.where(
      "base_price_minor",
      ">=",
      String(pesosToCentavos(options.minPricePesos)),
    );

  if (options.maxPricePesos !== undefined)
    query = query.where(
      "base_price_minor",
      "<=",
      String(pesosToCentavos(options.maxPricePesos)),
    );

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
