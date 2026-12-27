import {
  packageAddonsSchema,
  packageContentsSchema,
  type PackageContents,
} from "@event-management/contracts/catalog-service-terms";
import { centavosToPesos } from "@event-management/contracts/money";
import type { Selectable } from "kysely";
import type { Packages, Services } from "../../../db/types.js";

type PackageRecord = Pick<
  Selectable<Packages>,
  | "id"
  | "name"
  | "description"
  | "price"
  | "max_guests"
  | "event_type"
  | "duration_minutes"
  | "default_down_payment_minor"
  | "venue_id"
  | "venue_is_optional"
  | "contents"
  | "addons"
  | "package_type"
  | "archived_at"
>;

type ServiceRecord = Pick<
  Selectable<Services>,
  | "id"
  | "name"
  | "description"
  | "category"
  | "provider_type"
  | "available_quantity"
  | "available_unit"
  | "minimum_lead_days"
  | "pricing_mode"
  | "minimum_pax"
  | "rate_unit"
  | "base_price_minor"
  | "included_pax"
  | "included_minutes"
  | "extra_pax_rate_minor"
  | "extra_hour_rate_minor"
  | "maximum_pax"
  | "maximum_minutes"
  | "archived_at"
>;

export type PrepareCatalogKnowledgeInput =
  | {
      kind: "package";
      record: PackageRecord;
      serviceNames?: ReadonlyMap<string, string>;
      serviceBases?: ReadonlyMap<
        string,
        { pax: number | null; minutes: number | null }
      >;
      venueNames?: ReadonlyMap<string, string>;
    }
  | {
      kind: "service";
      record: ServiceRecord;
    };

type PreparedCatalogKnowledgeChunk = {
  chunkKey: string;
  contentMarkdown: string;
  mediaId: string | null;
};

function nonemptyLine(label: string, value: string | null | undefined) {
  return value ? [`${label}: ${value}`] : [];
}

function minorToPesos(value: string | number | bigint | null) {
  return value === null ? null : centavosToPesos(Number(value));
}

function packageContents(record: PackageRecord): PackageContents {
  const parsed = packageContentsSchema.safeParse(record.contents);

  return parsed.success ? parsed.data : { inclusions: [], exclusions: [] };
}

function inclusionLines(
  contents: PackageContents,
  serviceNames: ReadonlyMap<string, string> | undefined,
  serviceBases:
    | ReadonlyMap<string, { pax: number | null; minutes: number | null }>
    | undefined,
) {
  const lines: string[] = [];

  for (const inclusion of contents.inclusions) {
    if (inclusion.type === "service") {
      const base = serviceBases?.get(inclusion.service_id.toLowerCase());
      const name = serviceNames
        ?.get(inclusion.service_id.toLowerCase())
        ?.trim()
        .replace(/\s+/g, " ");

      lines.push(
        [
          name
            ? `Included service: ${name.replace(
                /[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/g,
                "\\$&",
              )}`
            : `Included service ID: ${inclusion.service_id}`,
          `pax: ${base?.pax ?? "not specified"}`,
          `minutes: ${base?.minutes ?? "not specified"}`,
        ].join(" — "),
      );
    } else if (inclusion.type === "item") {
      lines.push(
        `Included item: ${inclusion.name} — ${inclusion.quantity} ${inclusion.unit}`,
      );
    } else {
      lines.push(`Note: ${inclusion.text}`);
    }
  }

  return lines;
}

function packageOverview(
  input: Extract<PrepareCatalogKnowledgeInput, { kind: "package" }>,
) {
  const { record } = input;
  const contents = packageContents(record);
  const downPayment = minorToPesos(record.default_down_payment_minor);
  const venueName = record.venue_id
    ? input.venueNames?.get(record.venue_id)
    : undefined;

  const lines = [
    "Catalog package",
    `Name: ${record.name}`,
    ...nonemptyLine("Description", record.description),
    ...nonemptyLine("Event type", record.event_type),
    `Price: PHP ${record.price} per package.`,
    `Capacity: up to ${record.max_guests} guests.`,
    ...(record.duration_minutes !== null
      ? [`Duration: ${record.duration_minutes} minutes.`]
      : []),
    ...(downPayment !== null && downPayment > 0
      ? [`Default down payment: PHP ${downPayment}.`]
      : []),
    ...(record.venue_id
      ? [
          `Venue: ${venueName ?? "Linked venue"} (${
            record.venue_is_optional ? "optional" : "required"
          }).`,
        ]
      : []),
  ];

  const inclusions = inclusionLines(
    contents,
    input.serviceNames,
    input.serviceBases,
  );

  if (inclusions.length) lines.push("Included:", ...inclusions);

  if (contents.exclusions.length)
    lines.push(
      "Exclusions:",
      ...contents.exclusions.map((item) => `- ${item}`),
    );

  const addons = packageAddonsSchema.safeParse(record.addons);

  if (addons.success && addons.data.length)
    lines.push(
      "Optional add-ons:",
      ...addons.data.map(
        (addon) =>
          `- ${addon.label}: PHP ${centavosToPesos(addon.priceMinor)} per ${addon.unit}`,
      ),
    );

  return lines.join("\n");
}

function serviceOverview(
  input: Extract<PrepareCatalogKnowledgeInput, { kind: "service" }>,
) {
  const { record } = input;
  const basePrice = minorToPesos(record.base_price_minor);

  const lines = [
    "Catalog service",
    `Name: ${record.name}`,
    ...nonemptyLine("Description", record.description),
    ...nonemptyLine("Category", record.category),
    ...nonemptyLine("Provider type", record.provider_type),
    ...(record.available_quantity !== null || record.available_unit !== null
      ? [
          `Availability: ${record.available_quantity ?? "unspecified"} ${
            record.available_unit ?? ""
          }.`.trim(),
        ]
      : []),
    `Minimum lead days: ${record.minimum_lead_days}.`,
    `Pricing mode: ${record.pricing_mode}.`,
    ...(record.pricing_mode === "rate"
      ? [
          `Rate: PHP ${basePrice ?? "on request"} per ${record.rate_unit ?? "unit"}.`,
          `Maximum pax: ${record.maximum_pax ?? "no maximum"}.`,
          `Maximum minutes: ${record.maximum_minutes ?? "no maximum"}.`,
        ]
      : [`Base price: PHP ${basePrice ?? "on request"}.`]),
    ...(record.minimum_pax !== null
      ? [`Minimum pax: ${record.minimum_pax}.`]
      : []),
  ];

  if (record.pricing_mode === "base_excess") {
    lines.push(
      `Included pax: ${record.included_pax ?? "not specified"}.`,
      `Included minutes: ${record.included_minutes ?? "not specified"}.`,
      `Extra pax rate: ${
        minorToPesos(record.extra_pax_rate_minor) !== null
          ? `PHP ${minorToPesos(record.extra_pax_rate_minor)} per pax`
          : "not specified"
      }.`,
      `Extra hour rate: ${
        minorToPesos(record.extra_hour_rate_minor) !== null
          ? `PHP ${minorToPesos(record.extra_hour_rate_minor)} per hour`
          : "not specified"
      }.`,
      `Maximum pax: ${record.maximum_pax ?? "no maximum"}.`,
      `Maximum minutes: ${record.maximum_minutes ?? "no maximum"}.`,
    );
  }

  return lines.join("\n");
}

export function prepareCatalogKnowledge(
  input: PrepareCatalogKnowledgeInput,
): PreparedCatalogKnowledgeChunk[] {
  if (input.kind === "package") {
    if (
      input.record.package_type !== "catalog" ||
      input.record.archived_at !== null
    )
      return [];
  } else if (
    input.record.archived_at !== null ||
    (input.record.pricing_mode === "rate" && !input.record.rate_unit)
  )
    return [];

  const overview =
    input.kind === "package" ? packageOverview(input) : serviceOverview(input);

  return [{ chunkKey: "text", contentMarkdown: overview, mediaId: null }];
}
