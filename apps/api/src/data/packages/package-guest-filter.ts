import type { CatalogItem } from "../catalog/catalog-version.js";
import { sql, type ExpressionBuilder } from "kysely";
import type { DB } from "../../db/types.js";

export function packageGuestFilter(
  eb: ExpressionBuilder<Omit<DB, "packages"> & { packages: CatalogItem<"packages"> }, "packages">,
  guests: number,
) {
  return eb.or([
    eb("packages.max_guests", ">=", guests),
    sql<boolean>`${eb.ref("packages.addons")} @> '[{"unit":"guest"}]'::jsonb`,
  ]);
}
