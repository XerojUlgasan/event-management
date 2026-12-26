import { sql } from "kysely";

/** Hides `rate` rows without a rate unit, which cannot be priced or quoted. */
export const pricedService = () =>
  sql<boolean>`(services.pricing_mode <> 'rate' OR services.rate_unit IS NOT NULL)`;
