import { pesosToCentavos } from "@event-management/contracts/money";
import type { Transaction } from "kysely";
import {
  publicCatalogPackages,
  publicCatalogServices,
} from "./public-catalog-queries.js";
import { packageGuestFilter } from "../packages/package-guest-filter.js";
import type { DB } from "../../db/types.js";

type Filters = {
  catalogType: "package" | "service";
  minPricePesos?: number;
  maxPricePesos?: number;
  pax?: number;
  pricingType?: "fixed" | "base_excess" | "rate";
};

const pesos = (value: string | null) =>
  value === null ? null : Number(value) / 100;

export async function searchPublicCatalogData(
  db: Transaction<DB>,
  input: Filters,
  organizerId?: string,
) {
  if (input.catalogType === "package") {
    let q = publicCatalogPackages(db, organizerId).select([
      "id",
      "name",
      "slug",
      "description",
      "price",
      "max_guests",
    ]);

    if (input.minPricePesos !== undefined)
      q = q.where("price", ">=", input.minPricePesos);

    if (input.maxPricePesos !== undefined)
      q = q.where("price", "<=", input.maxPricePesos);

    const { pax } = input;

    if (pax !== undefined) q = q.where((eb) => packageGuestFilter(eb, pax));

    return (await q.execute()).map((row) => ({
      id: row.id,
      type: "package" as const,
      name: row.name,
      slug: row.slug,
      description: row.description,
      price: {
        type: "package" as const,
        amountPesos: row.price,
        unit: "per package" as const,
        currency: "PHP" as const,
      },
      capacity: row.max_guests,
    }));
  }

  let q = publicCatalogServices(db, organizerId).select([
    "id",
    "name",
    "slug",
    "description",
    "pricing_mode",
    "base_price_minor",
    "included_pax",
    "included_minutes",
    "extra_pax_rate_minor",
    "extra_hour_rate_minor",
    "maximum_pax",
    "maximum_minutes",
    "minimum_pax",
    "rate_unit",
  ]);

  if (input.pricingType !== undefined)
    q = q.where("pricing_mode", "=", input.pricingType);

  if (input.minPricePesos !== undefined)
    q = q.where(
      "base_price_minor",
      ">=",
      String(pesosToCentavos(input.minPricePesos)),
    );

  if (input.maxPricePesos !== undefined)
    q = q.where(
      "base_price_minor",
      "<=",
      String(pesosToCentavos(input.maxPricePesos)),
    );

  if (input.pax !== undefined)
    q = q.where((eb) =>
      eb.or([
        eb("maximum_pax", "is", null),
        eb("maximum_pax", ">=", input.pax!),
      ]),
    );

  return (await q.execute()).map((row) => ({
    id: row.id,
    type: "service" as const,
    name: row.name,
    slug: row.slug,
    description: row.description,
    price: {
      type: row.pricing_mode,
      basePricePesos: pesos(row.base_price_minor),
      currency: "PHP" as const,
      ...(row.pricing_mode === "rate"
        ? {
            unit:
              row.rate_unit === "hour"
                ? ("per hour" as const)
                : ("per pax" as const),
            minimumPax: row.minimum_pax,
            maximumPax: row.maximum_pax,
            maximumMinutes: row.maximum_minutes,
          }
        : {}),
      ...(row.pricing_mode === "base_excess"
        ? {
            includedPax: row.included_pax,
            includedMinutes: row.included_minutes,
            extraPaxRatePesos: pesos(row.extra_pax_rate_minor),
            extraHourRatePesos: pesos(row.extra_hour_rate_minor),
            maximumPax: row.maximum_pax,
            maximumMinutes: row.maximum_minutes,
          }
        : {}),
    },
    capacity: row.maximum_pax,
  }));
}
