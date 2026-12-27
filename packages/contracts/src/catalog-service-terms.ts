import { z } from "zod";
import {
  MAX_PACKAGE_ADDON_LABEL_LENGTH,
  MAX_PACKAGE_ADDONS,
} from "./limits/catalog.js";

const positiveWholeNumber = z.number().int().positive().max(2147483647);

export const SERVICE_PRICING_MODES = ["fixed", "base_excess", "rate"] as const;

export type ServicePricingMode = (typeof SERVICE_PRICING_MODES)[number];

/** Modes accepted by active write paths. */
export const ACTIVE_SERVICE_PRICING_MODES = [
  "fixed",
  "base_excess",
  "rate",
] as const;

export type ActiveServicePricingMode =
  (typeof ACTIVE_SERVICE_PRICING_MODES)[number];

/** Unit for `rate` pricing, where `basePriceMinor` is the rate amount. */
export const SERVICE_RATE_UNITS = ["pax", "hour"] as const;

export type ServiceRateUnit = (typeof SERVICE_RATE_UNITS)[number];

export const serviceRateUnitSchema = z.enum(SERVICE_RATE_UNITS);

export const SERVICE_CATEGORIES = [
  "catering",
  "hosting",
  "photography",
  "videography",
  "decoration",
  "entertainment",
  "makeup",
  "attire",
  "transport",
  "audio_visual",
  "planning",
  "other",
] as const;

export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

export const serviceCategorySchema = z.enum(SERVICE_CATEGORIES);

const positiveMinor = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

const optionalPositiveInt = positiveWholeNumber.nullable();

const optionalMinor = positiveMinor.nullable();

export const servicePricingTermsSchema = z
  .object({
    pricingMode: z.enum(ACTIVE_SERVICE_PRICING_MODES),
    basePriceMinor: positiveMinor,
    includedPax: optionalPositiveInt,
    includedMinutes: optionalPositiveInt,
    extraPaxRateMinor: optionalMinor,
    extraHourRateMinor: optionalMinor,
    maximumPax: optionalPositiveInt,
    maximumMinutes: optionalPositiveInt,
    minimumPax: optionalPositiveInt.optional(),
    /** Required in `rate` mode and ignored otherwise. */
    rateUnit: serviceRateUnitSchema.nullable().optional(),
  })
  .strict()
  .superRefine((terms, ctx) => {
    if (
      terms.maximumPax !== null &&
      terms.minimumPax != null &&
      terms.maximumPax < terms.minimumPax
    )
      ctx.addIssue({
        code: "custom",
        message: "Maximum pax must be at least the minimum pax",
        path: ["maximumPax"],
      });

    if (terms.pricingMode === "rate" && !terms.rateUnit)
      ctx.addIssue({
        code: "custom",
        message: "A rate unit is required for rate pricing",
        path: ["rateUnit"],
      });

    // Included amounts and excess rates only apply to base-plus-excess pricing.
    if (terms.pricingMode !== "base_excess") return;

    if (
      terms.maximumPax !== null &&
      terms.includedPax !== null &&
      terms.maximumPax < terms.includedPax
    )
      ctx.addIssue({
        code: "custom",
        message: "Maximum pax must be at least the included pax",
        path: ["maximumPax"],
      });

    if (
      terms.maximumMinutes !== null &&
      terms.includedMinutes !== null &&
      terms.maximumMinutes < terms.includedMinutes
    )
      ctx.addIssue({
        code: "custom",
        message: "Maximum minutes must be at least the included minutes",
        path: ["maximumMinutes"],
      });

    const excessPaxPossible =
      terms.includedPax !== null &&
      (terms.maximumPax === null || terms.maximumPax > terms.includedPax);

    if (excessPaxPossible && terms.extraPaxRateMinor === null)
      ctx.addIssue({
        code: "custom",
        message:
          "An excess pax rate is required when pax can exceed the included amount",
        path: ["extraPaxRateMinor"],
      });

    const excessMinutesPossible =
      terms.includedMinutes !== null &&
      (terms.maximumMinutes === null ||
        terms.maximumMinutes > terms.includedMinutes);

    if (excessMinutesPossible && terms.extraHourRateMinor === null)
      ctx.addIssue({
        code: "custom",
        message:
          "An excess hour rate is required when minutes can exceed the included amount",
        path: ["extraHourRateMinor"],
      });
  });

// Saving only. Services saved before this rule must stay readable.
export const servicePricingTermsInputSchema =
  servicePricingTermsSchema.superRefine((terms, ctx) => {
    if (terms.pricingMode !== "base_excess") return;

    if (terms.extraPaxRateMinor !== null && terms.includedPax === null)
      ctx.addIssue({
        code: "custom",
        message: "Enter the included guests for this rate",
        path: ["includedPax"],
      });

    if (terms.extraHourRateMinor !== null && terms.includedMinutes === null)
      ctx.addIssue({
        code: "custom",
        message: "Enter the included hours for this rate",
        path: ["includedMinutes"],
      });

    if (terms.includedPax === null || terms.includedMinutes === null) return;

    if (terms.extraPaxRateMinor === null)
      ctx.addIssue({
        code: "custom",
        message: "Enter the extra guest rate",
        path: ["extraPaxRateMinor"],
      });

    if (terms.extraHourRateMinor === null)
      ctx.addIssue({
        code: "custom",
        message: "Enter the extra hour rate",
        path: ["extraHourRateMinor"],
      });
  });

export type ServicePricingTerms = z.infer<typeof servicePricingTermsSchema>;

/**
 * Hard intake caps for one requested service. `requestedHours` is decimal
 * hours; `maximumMinutes` compares against `requestedHours * 60`.
 */
export function requestedServiceLimitError(
  terms: Pick<ServicePricingTerms, "maximumPax" | "maximumMinutes"> | null,
  request: { requestedPax?: number | null; requestedHours?: number | null },
): string | null {
  if (!terms) return null;

  if (
    terms.maximumPax !== null &&
    request.requestedPax != null &&
    request.requestedPax > terms.maximumPax
  )
    return `Requested pax exceeds the maximum of ${terms.maximumPax}.`;

  if (
    terms.maximumMinutes !== null &&
    request.requestedHours != null &&
    request.requestedHours * 60 > terms.maximumMinutes
  )
    return `Requested duration exceeds the maximum of ${terms.maximumMinutes} minutes.`;

  return null;
}

export type BaseExcessResult =
  | { ok: true; totalMinor: bigint; extraPax: number; extraHours: number }
  | {
      ok: false;
      reason: "max_pax_exceeded" | "max_minutes_exceeded" | "missing_rate";
    };

export function calculateBaseExcessTotalMinor(input: {
  basePriceMinor: bigint;
  pax: number | null;
  minutes: number | null;
  includedPax: number | null;
  includedMinutes: number | null;
  extraPaxRateMinor: bigint | null;
  extraHourRateMinor: bigint | null;
  maximumPax: number | null;
  maximumMinutes: number | null;
}): BaseExcessResult {
  if (
    input.maximumPax !== null &&
    input.pax !== null &&
    input.pax > input.maximumPax
  )
    return { ok: false, reason: "max_pax_exceeded" };

  if (
    input.maximumMinutes !== null &&
    input.minutes !== null &&
    input.minutes > input.maximumMinutes
  )
    return { ok: false, reason: "max_minutes_exceeded" };

  const extraPax =
    input.includedPax !== null && input.pax !== null
      ? Math.max(0, input.pax - input.includedPax)
      : 0;
  const extraMinutes =
    input.includedMinutes !== null && input.minutes !== null
      ? Math.max(0, input.minutes - input.includedMinutes)
      : 0;
  const extraHours = Math.ceil(extraMinutes / 60);

  if (extraPax > 0 && input.extraPaxRateMinor === null)
    return { ok: false, reason: "missing_rate" };

  if (extraHours > 0 && input.extraHourRateMinor === null)
    return { ok: false, reason: "missing_rate" };

  const totalMinor =
    input.basePriceMinor +
    BigInt(extraPax) * (input.extraPaxRateMinor ?? 0n) +
    BigInt(extraHours) * (input.extraHourRateMinor ?? 0n);

  return { ok: true, totalMinor, extraPax, extraHours };
}

export type ServiceTotalFailure =
  | "max_pax_exceeded"
  | "max_minutes_exceeded"
  | "missing_rate"
  | "missing_rate_unit"
  | "missing_pax"
  | "missing_minutes";

export type ServiceTotalResult =
  | {
      ok: true;
      totalMinor: bigint;
      extraPax: number;
      extraHours: number;
      /** Pax charged by a per-pax rate, after the minimum applies. */
      billedPax: number | null;
    }
  | { ok: false; reason: ServiceTotalFailure };

/**
 * Totals one service line. `rate` charges `basePriceMinor` per pax (at least
 * `minimumPax`) or per hour (pro-rated by minute, half-up to whole centavos).
 * Other modes follow `calculateBaseExcessTotalMinor`.
 */
export function calculateServiceTotalMinor(
  input: Parameters<typeof calculateBaseExcessTotalMinor>[0] & {
    pricingMode: ServicePricingMode;
    rateUnit?: ServiceRateUnit | null;
    minimumPax?: number | null;
  },
): ServiceTotalResult {
  if (input.pricingMode !== "rate") {
    const result = calculateBaseExcessTotalMinor(
      input.pricingMode === "fixed"
        ? { ...input, includedPax: null, includedMinutes: null }
        : input,
    );

    return result.ok ? { ...result, billedPax: null } : result;
  }

  if (
    input.maximumPax !== null &&
    input.pax !== null &&
    input.pax > input.maximumPax
  )
    return { ok: false, reason: "max_pax_exceeded" };

  if (
    input.maximumMinutes !== null &&
    input.minutes !== null &&
    input.minutes > input.maximumMinutes
  )
    return { ok: false, reason: "max_minutes_exceeded" };

  const total = { ok: true as const, extraPax: 0, extraHours: 0 };

  if (input.rateUnit === "pax") {
    if (input.pax === null) return { ok: false, reason: "missing_pax" };

    const billedPax = Math.max(input.pax, input.minimumPax ?? 1);

    return {
      ...total,
      billedPax,
      totalMinor: input.basePriceMinor * BigInt(billedPax),
    };
  }

  if (input.rateUnit === "hour") {
    if (input.minutes === null) return { ok: false, reason: "missing_minutes" };

    return {
      ...total,
      billedPax: null,
      totalMinor: (input.basePriceMinor * BigInt(input.minutes) + 30n) / 60n,
    };
  }

  return { ok: false, reason: "missing_rate_unit" };
}

export const PACKAGE_ADDON_UNITS = ["guest", "hour", "item"] as const;

export type PackageAddonUnit = (typeof PACKAGE_ADDON_UNITS)[number];

export const packageAddonSchema = z
  .object({
    id: z.string().min(1).max(100),
    label: z.string().trim().min(1).max(MAX_PACKAGE_ADDON_LABEL_LENGTH),
    unit: z.enum(PACKAGE_ADDON_UNITS),
    priceMinor: positiveMinor,
  })
  .strict();

export const packageAddonsSchema = z
  .array(packageAddonSchema)
  .max(MAX_PACKAGE_ADDONS)
  .refine(
    (addons) => new Set(addons.map(({ id }) => id)).size === addons.length,
    "Add-on ids must be unique",
  );

// Saving only. Packages saved before this rule must stay readable.
export const packageAddonsInputSchema = packageAddonsSchema.superRefine(
  (addons, ctx) => {
    for (const unit of ["guest", "hour"] as const) {
      const indexes = addons.flatMap((addon, index) =>
        addon.unit === unit ? [index] : [],
      );

      for (const index of indexes.slice(1))
        ctx.addIssue({
          code: "custom",
          path: [index, "unit"],
          message: `Only one per-${unit} add-on is allowed`,
        });
    }
  },
);

export type PackageAddon = z.infer<typeof packageAddonSchema>;

export const PACKAGE_INCLUSION_UNITS = [
  "pax",
  "hour",
  "item",
  "team",
  "event",
] as const;

export type PackageInclusionUnit = (typeof PACKAGE_INCLUSION_UNITS)[number];

export const packageInclusionUnitSchema = z.enum(PACKAGE_INCLUSION_UNITS);

const MAX_PACKAGE_CONTENTS_ITEMS = 100;
const MAX_PACKAGE_EXCLUSIONS = 50;
const MAX_HOUSE_RULES = 50;

export const packageServiceInclusionSchema = z
  .object({
    type: z.literal("service"),
    service_id: z.string().uuid(),
    pax: z.unknown().optional(),
    minutes: z.unknown().optional(),
  })
  .strict()
  .transform(({ type, service_id }) => ({
    type,
    service_id: service_id.toLowerCase(),
  }));

export const packageItemInclusionSchema = z
  .object({
    type: z.literal("item"),
    name: z.string().trim().min(1).max(500),
    quantity: z.number().positive().max(1_000_000),
    unit: packageInclusionUnitSchema,
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.unit === "hour") {
      if (!Number.isFinite(item.quantity))
        ctx.addIssue({
          code: "custom",
          message: "Hourly quantities must be finite",
          path: ["quantity"],
        });
    } else if (!Number.isInteger(item.quantity))
      ctx.addIssue({
        code: "custom",
        message: "Quantities must be whole numbers for this unit",
        path: ["quantity"],
      });
  });

export const packageNoteInclusionSchema = z
  .object({
    type: z.literal("note"),
    text: z.string().trim().min(1).max(2000),
  })
  .strict();

export const packageInclusionSchema = z.discriminatedUnion("type", [
  packageItemInclusionSchema,
  packageNoteInclusionSchema,
]);

export const packageContentsSchema = z
  .object({
    inclusions: z.array(packageInclusionSchema).max(MAX_PACKAGE_CONTENTS_ITEMS),
    exclusions: z
      .array(z.string().trim().min(1).max(500))
      .max(MAX_PACKAGE_EXCLUSIONS),
  })
  .strict();

export type PackageContents = z.infer<typeof packageContentsSchema>;

export type PackageInclusion = z.infer<typeof packageInclusionSchema>;

export const houseRuleSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    rule: z.string().trim().min(1).max(2000),
  })
  .strict();

export const houseRulesSchema = z.array(houseRuleSchema).max(MAX_HOUSE_RULES);

export type HouseRule = z.infer<typeof houseRuleSchema>;

/** Terms stored for one service in one package. Null rates inherit the service rate. */
export const packageServiceRowSchema = z
  .object({
    serviceId: z.string().uuid(),
    includedPax: optionalPositiveInt,
    includedMinutes: optionalPositiveInt,
    allowExtraGuests: z.boolean(),
    extraPaxRateMinor: optionalMinor,
    allowExtraHours: z.boolean(),
    extraHourRateMinor: optionalMinor,
    sortOrder: z.number().int(),
  })
  .strict();

export type PackageServiceRow = z.infer<typeof packageServiceRowSchema>;

export const packageServiceCardSchema = packageServiceRowSchema.extend({
  name: z.string(),
  slug: z.string(),
  imageUrl: z.string().nullable(),
  standalone: servicePricingTermsSchema,
});
export type PackageServiceCard = z.infer<typeof packageServiceCardSchema>;

export function resolvePackageServiceTerms(
  service: ServicePricingTerms,
  row: PackageServiceRow,
) {
  return {
    includedPax: row.includedPax,
    includedMinutes: row.includedMinutes,
    allowExtraGuests: row.allowExtraGuests,
    allowExtraHours: row.allowExtraHours,
    extraPaxRateMinor:
      row.extraPaxRateMinor ??
      service.extraPaxRateMinor ??
      (service.pricingMode === "rate" && service.rateUnit === "pax"
        ? service.basePriceMinor
        : null),
    extraHourRateMinor:
      row.extraHourRateMinor ??
      service.extraHourRateMinor ??
      (service.pricingMode === "rate" && service.rateUnit === "hour"
        ? service.basePriceMinor
        : null),
  };
}

export type ResolvedPackageServiceTerms = ReturnType<
  typeof resolvePackageServiceTerms
>;

/** Validate package-specific units against the service's chargeable units and limits. */
export function validatePackageServiceTerms(
  service: ServicePricingTerms,
  row: PackageServiceRow,
): string[] {
  const guests =
    service.pricingMode === "rate"
      ? service.rateUnit === "pax"
      : service.pricingMode === "base_excess" && service.includedPax !== null;
  const hours =
    service.pricingMode === "rate"
      ? service.rateUnit === "hour"
      : service.pricingMode === "base_excess" &&
        service.includedMinutes !== null;
  const errors: string[] = [];
  if (guests !== (row.includedPax !== null))
    errors.push("Included guests must match the service's chargeable units.");
  if (hours !== (row.includedMinutes !== null))
    errors.push("Included minutes must match the service's chargeable units.");
  if (!guests && (row.allowExtraGuests || row.extraPaxRateMinor !== null))
    errors.push("Extra guests are not supported by this service.");
  if (!hours && (row.allowExtraHours || row.extraHourRateMinor !== null))
    errors.push("Extra hours are not supported by this service.");
  if (!row.allowExtraGuests && row.extraPaxRateMinor !== null)
    errors.push("An extra guest rate requires extra guests to be enabled.");
  if (!row.allowExtraHours && row.extraHourRateMinor !== null)
    errors.push("An extra hour rate requires extra hours to be enabled.");
  if (
    row.includedPax !== null &&
    service.maximumPax !== null &&
    row.includedPax > service.maximumPax
  )
    errors.push("Included guests exceed the service maximum.");
  if (
    row.includedMinutes !== null &&
    service.maximumMinutes !== null &&
    row.includedMinutes > service.maximumMinutes
  )
    errors.push("Included minutes exceed the service maximum.");
  return errors;
}

/** Report prohibited or over-limit requests without pricing them. */
export function packageServiceRequestProblems(
  terms: ResolvedPackageServiceTerms,
  limits: Pick<ServicePricingTerms, "maximumPax" | "maximumMinutes">,
  request: { requestedPax?: number | null; requestedHours?: number | null },
): string[] {
  const errors: string[] = [];
  const limit = requestedServiceLimitError(limits, request);
  if (limit) errors.push(limit);
  if (
    request.requestedPax != null &&
    terms.includedPax !== null &&
    request.requestedPax > terms.includedPax &&
    !terms.allowExtraGuests
  )
    errors.push("Extra guests are not available.");
  if (
    request.requestedHours != null &&
    terms.includedMinutes !== null &&
    request.requestedHours * 60 > terms.includedMinutes &&
    !terms.allowExtraHours
  )
    errors.push("Extra hours are not available.");
  return errors;
}
