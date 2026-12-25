import {
  publicCatalogUrl,
  type OrganizerCatalogScope,
} from "./organizer-catalog-scope.js";
import {
  catalogRecommendationsSchema,
  MAX_NEW_CATALOG_RECOMMENDATIONS,
  type CatalogRecommendation,
} from "@event-management/contracts/messages";
import { pesosToCentavos } from "@event-management/contracts/money";
import type { Kysely } from "kysely";
import { z } from "zod";
import {
  getPublicCatalogItemData,
  listPublicServiceNamesData,
} from "../../data/ai/get-public-catalog-item.js";
import { listTurnCatalogLookupsData } from "../../data/ai/list-turn-catalog-lookups.js";
import type { Database } from "../../data/catalog/catalog-types.js";
import type { DB } from "../../db/types.js";
import { catalogReference } from "../../utils/catalog-reference.js";
import { packageContentsSchema } from "@event-management/contracts/catalog-service-terms";

const listingType = z.enum(["package", "service"]);

const selectionSchema = z.strictObject({
  catalogType: listingType,
  id: z.uuid(),
});

export const attachCatalogRecommendationsInputSchema = z.strictObject({
  items: z.array(selectionSchema).min(1).max(MAX_NEW_CATALOG_RECOMMENDATIONS),
});

export const recommendationSearchResultsSchema = z.object({
  photoAttachmentId: z.uuid().optional(),
  results: z.array(
    z.object({ type: listingType, id: z.uuid(), url: z.string().optional() }),
  ),
});

type Selection = z.infer<typeof selectionSchema>;

const listingKey = (type: Selection["catalogType"], id: string) =>
  `${type}:${id.toLowerCase()}`;

async function readRecommendation(
  db: Database,
  selection: Selection,
  organizerCatalog?: OrganizerCatalogScope,
): Promise<CatalogRecommendation | null> {
  const listing = await getPublicCatalogItemData(
    db,
    selection,
    organizerCatalog?.id,
  );

  if (!listing) return null;

  const reference = {
    ...catalogReference(listing),
    ...(organizerCatalog && {
      url: publicCatalogUrl(listing.type, listing.slug, organizerCatalog),
    }),
    description: Array.from(listing.description).slice(0, 240).join(""),
  };

  const minor = (value: string | null) =>
    value === null ? null : Number(value);

  if (listing.type === "service")
    return {
      ...reference,
      type: "service",
      fixedPricePesos: listing.fixed_price_pesos,
      hourlyRatePesos: listing.hourly_rate_pesos,
      includedHours: listing.included_hours,
      pricingMode: listing.pricing_mode,
      rateUnit: listing.rate_unit as "pax" | "hour" | null,
      minimumPax: listing.minimum_pax,
      basePriceMinor: Number(listing.base_price_minor),
      includedPax: listing.included_pax,
      includedMinutes: listing.included_minutes,
      extraPaxRateMinor: minor(listing.extra_pax_rate_minor),
      extraHourRateMinor: minor(listing.extra_hour_rate_minor),
      maximumPax: listing.maximum_pax,
      maximumMinutes: listing.maximum_minutes,
    };

  const contents = packageContentsSchema.safeParse(listing.contents);
  const parsed = contents.success
    ? contents.data
    : { inclusions: [], exclusions: [] };

  const serviceIds = parsed.inclusions.flatMap((inclusion) =>
    inclusion.type === "service" ? [inclusion.service_id] : [],
  );

  const serviceNames = await listPublicServiceNamesData(
    db,
    serviceIds,
    organizerCatalog?.id,
  );

  const inclusions = parsed.inclusions
    .flatMap((inclusion) => {
      if (inclusion.type !== "service") return [];

      const name = serviceNames.get(inclusion.service_id.toLowerCase());

      return name
        ? [
            {
              name,
              includedHours: null,
              hourlyRatePesos: null,
              serviceId: inclusion.service_id,
              pax: inclusion.pax ?? null,
              minutes: inclusion.minutes ?? null,
            },
          ]
        : [];
    })
    .slice(0, 6);

  return {
    ...reference,
    type: "package",
    price: {
      kind: "fixed",
      currency: "PHP",
      amountMinor: pesosToCentavos(listing.price),
    },
    maxGuests: listing.max_guests,
    inclusions,
  };
}

export async function buildCatalogRecommendations({
  db,
  turnId,
  customerMessageId,
  items,
  organizerCatalog,
}: {
  db: Kysely<DB>;
  turnId: string;
  customerMessageId: string;
  items: Selection[];
  organizerCatalog?: OrganizerCatalogScope;
}) {
  const keys = items.map(({ catalogType, id }) => listingKey(catalogType, id));

  if (new Set(keys).size !== keys.length) return null;

  const lookups = await listTurnCatalogLookupsData(
    db,
    turnId,
    customerMessageId,
  );
  const eligible = new Set<string>();
  const photoReferences = new Set<string>();

  for (const lookup of lookups) {
    if (lookup.tool_name === "searchPublicCatalog") {
      const parsed = recommendationSearchResultsSchema.safeParse(
        lookup.search_output,
      );

      if (parsed.success) {
        if (parsed.data.photoAttachmentId)
          photoReferences.add(parsed.data.photoAttachmentId);

        for (const { type, id } of parsed.data.results)
          eligible.add(listingKey(type, id));
      }
    } else {
      const parsed = selectionSchema.passthrough().safeParse(lookup.input);

      if (parsed.success)
        eligible.add(listingKey(parsed.data.catalogType, parsed.data.id));
    }
  }

  // The flat cards cannot identify which reference photo matched each item.
  if (photoReferences.size > 1 || !keys.every((key) => eligible.has(key)))
    return null;

  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .execute(async (trx) => {
      const recommendations = [];

      for (const item of items) {
        const recommendation = await readRecommendation(
          trx,
          item,
          organizerCatalog,
        );

        if (!recommendation) return null;

        recommendations.push(recommendation);
      }

      return catalogRecommendationsSchema.parse(recommendations);
    });
}
