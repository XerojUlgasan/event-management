import {
  publicCatalogUrl,
  type OrganizerCatalogScope,
} from "./organizer-catalog-scope.js";
import { MAX_CURSOR_LENGTH } from "@event-management/contracts/pagination";
import {
  packageAddonsSchema,
  packageContentsSchema,
} from "@event-management/contracts/catalog-service-terms";
import { centavosToPesos } from "@event-management/contracts/money";
import { z } from "@hono/zod-openapi";
import type { Kysely } from "kysely";
import { HTTPException } from "hono/http-exception";
import type { DB } from "../../db/types.js";
import {
  getPublicCatalogItemData,
  listPublicServiceNamesData,
} from "../../data/ai/get-public-catalog-item.js";
import { encodePageCursor, parsePageCursor } from "../../utils/pagination.js";
import { catalogKnowledgeDigest } from "./catalog-knowledge-hash.js";

export const getPublicCatalogItemInputSchema = z.strictObject({
  catalogType: z.enum(["package", "service"]),
  id: z.string().uuid(),
  cursor: z.string().min(1).max(MAX_CURSOR_LENGTH).optional(),
});

type Input = z.infer<typeof getPublicCatalogItemInputSchema>;

export class PublicCatalogItemNotFound extends Error {
  constructor() {
    super("Public catalog item not found");
  }
}

// At worst JSON escapes each code point as six ASCII bytes. This leaves ample
// space under the 32 KiB serialized audit budget, even for control characters.
const PAGE_CODE_POINTS = 4000;

const positionSchema = z.strictObject({ offset: z.number().int().positive() });

const minorPesos = (value: string | null) =>
  value === null ? null : centavosToPesos(Number(value));

export async function getPublicCatalogItemService({
  db,
  input: rawInput,
  organizerCatalog,
  abortSignal,
}: {
  db: Kysely<DB>;
  input: Input;
  organizerCatalog?: OrganizerCatalogScope;
  abortSignal?: AbortSignal;
}): Promise<{ markdown: string; nextCursor: string | null }> {
  const input = getPublicCatalogItemInputSchema.parse(rawInput);
  abortSignal?.throwIfAborted();

  const document = await db
    .transaction()
    .setIsolationLevel("repeatable read")
    .execute(async (trx) => {
      const item = await getPublicCatalogItemData(
        trx,
        input,
        organizerCatalog?.id,
      );

      if (!item) throw new PublicCatalogItemNotFound();

      const lines = [
        `# ${item.name}`,
        `Type: ${item.type}`,
        `ID: ${item.id}`,
        `URL: ${publicCatalogUrl(item.type, item.slug, organizerCatalog)}`,
        `Updated at: ${new Date(item.updated_at).toISOString()}`,
        `Description: ${item.description}`,
      ];

      if (item.type === "package") {
        const contents = packageContentsSchema.safeParse(item.contents);
        const parsed = contents.success
          ? contents.data
          : { inclusions: [], exclusions: [] };

        const serviceIds = parsed.inclusions.flatMap((inclusion) =>
          inclusion.type === "service" ? [inclusion.service_id] : [],
        );

        const serviceNames = await listPublicServiceNamesData(
          trx,
          serviceIds,
          organizerCatalog?.id,
        );
        const downPayment = minorPesos(item.default_down_payment_minor);

        const addons = packageAddonsSchema.safeParse(item.addons).data ?? [];

        lines.push(
          `Price: PHP ${item.price} per package`,
          `Included guests: ${item.max_guests}`,
          ...(item.event_type ? [`Event type: ${item.event_type}`] : []),
          ...(item.duration_minutes !== null
            ? [`Duration: ${item.duration_minutes} minutes`]
            : []),
          ...(downPayment !== null && downPayment > 0
            ? [`Default down payment: PHP ${downPayment}`]
            : []),
          ...(item.venue_id
            ? [
                `Venue: ${item.venue_name ?? "Linked venue"} (${
                  item.venue_is_optional ? "optional" : "required"
                })`,
              ]
            : []),
          "",
          ...(addons.length
            ? [
                "## Package add-ons",
                ...addons.map(
                  ({ id, label, unit, priceMinor }) =>
                    `- ${label} — ID: ${JSON.stringify(id)} — PHP ${centavosToPesos(priceMinor)} per ${unit}`,
                ),
                "",
              ]
            : []),
          "## Contents",
        );

        const inclusions = parsed.inclusions.map((inclusion) => {
          if (inclusion.type === "service") {
            const service = serviceNames.get(
              inclusion.service_id.toLowerCase(),
            );

            return [
              service
                ? `Included service: ${service.name}`
                : `Included service ID: ${inclusion.service_id} (details unavailable)`,
              `pax: ${service?.includedPax ?? "not specified"}`,
              `minutes: ${service?.includedMinutes ?? "not specified"}`,
            ].join(" — ");
          }

          if (inclusion.type === "item")
            return `Included item: ${inclusion.name} — ${inclusion.quantity} ${inclusion.unit}`;

          return `Note: ${inclusion.text}`;
        });

        if (inclusions.length) lines.push("Included:", ...inclusions);
        else lines.push("Included: none listed");

        if (parsed.exclusions.length)
          lines.push(
            "Exclusions:",
            ...parsed.exclusions.map((item) => `- ${item}`),
          );
      } else {
        const basePrice = minorPesos(item.base_price_minor);

        lines.push(
          `Pricing mode: ${item.pricing_mode}`,
          item.pricing_mode === "rate"
            ? `Rate: PHP ${basePrice ?? "on request"} per ${item.rate_unit ?? "unit"}`
            : `Base price: PHP ${basePrice ?? "on request"}`,
          ...(item.minimum_pax !== null
            ? [`Minimum pax: ${item.minimum_pax}`]
            : []),
          ...(item.pricing_mode === "rate"
            ? [
                `Maximum pax: ${item.maximum_pax ?? "no maximum"}`,
                `Maximum minutes: ${item.maximum_minutes ?? "no maximum"}`,
              ]
            : []),
          `Category: ${item.category ?? "not specified"}`,
          `Provider type: ${item.provider_type}`,
          ...(item.available_quantity !== null || item.available_unit !== null
            ? [
                `Availability: ${item.available_quantity ?? "unspecified"} ${
                  item.available_unit ?? ""
                }`.trim(),
              ]
            : []),
          `Minimum lead days: ${item.minimum_lead_days}`,
        );

        if (item.pricing_mode === "base_excess") {
          lines.push(
            `Included pax: ${item.included_pax ?? "not specified"}`,
            `Included minutes: ${item.included_minutes ?? "not specified"}`,
            `Extra pax rate: ${
              minorPesos(item.extra_pax_rate_minor) !== null
                ? `PHP ${minorPesos(item.extra_pax_rate_minor)} per pax`
                : "not specified"
            }`,
            `Extra hour rate: ${
              minorPesos(item.extra_hour_rate_minor) !== null
                ? `PHP ${minorPesos(item.extra_hour_rate_minor)} per hour`
                : "not specified"
            }`,
            `Maximum pax: ${item.maximum_pax ?? "no maximum"}`,
            `Maximum minutes: ${item.maximum_minutes ?? "no maximum"}`,
          );
        }
      }

      return lines.join("\n");
    });

  abortSignal?.throwIfAborted();
  const scope = `public-catalog-item-v1:${catalogKnowledgeDigest(JSON.stringify([input.catalogType, input.id.toLowerCase(), document]))}`;
  const position = parsePageCursor(input.cursor, positionSchema, scope);
  const chars = Array.from(document);
  const offset = position?.offset ?? 0;

  if (offset >= chars.length || offset % PAGE_CODE_POINTS !== 0)
    throw new HTTPException(400, {
      message: "Invalid pagination cursor. Start again from the first page.",
    });

  const end = Math.min(offset + PAGE_CODE_POINTS, chars.length);
  const nextCursor =
    end < chars.length ? encodePageCursor(scope, { offset: end }) : null;
  const markdown = `${offset ? `Continuation of ${input.catalogType} ${input.id} (offset ${offset}):\n\n` : ""}${chars.slice(offset, end).join("")}\n\n---\nComplete: ${nextCursor === null}${nextCursor ? `\nNext cursor: ${nextCursor}` : ""}`;
  const result = { markdown, nextCursor };

  if (Buffer.byteLength(JSON.stringify(result, null, 2), "utf8") > 32 * 1024)
    throw new Error("Public catalog item page exceeds audit budget");

  abortSignal?.throwIfAborted();

  return result;
}
