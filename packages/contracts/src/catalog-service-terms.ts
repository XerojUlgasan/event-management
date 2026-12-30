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
    /** Required in `rate` mode and ignored otherwise. */
    rateUnit: serviceRateUnitSchema.nullable().optional(),
  })
  .strict()
  .superRefine((terms, ctx) => {
    if (terms.pricingMode === "rate" && !terms.rateUnit)
      ctx.addIssue({
        code: "custom",
        message: "A rate unit is required for rate pricing",
        path: ["rateUnit"],
      });

    // Included amounts and excess rates only apply to base-plus-excess pricing.
    if (terms.pricingMode !== "base_excess") return;

    if (terms.includedPax !== null && terms.extraPaxRateMinor === null)
      ctx.addIssue({
        code: "custom",
        message:
          "An excess pax rate is required when pax can exceed the included amount",
        path: ["extraPaxRateMinor"],
      });

    if (terms.includedMinutes !== null && terms.extraHourRateMinor === null)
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

export type BaseExcessResult =
  | { ok: true; totalMinor: bigint; extraPax: number; extraHours: number }
  | {
      ok: false;
      reason: "missing_rate";
    };

export function calculateBaseExcessTotalMinor(input: {
  basePriceMinor: bigint;
  pax: number | null;
  minutes: number | null;
  includedPax: number | null;
  includedMinutes: number | null;
  extraPaxRateMinor: bigint | null;
  extraHourRateMinor: bigint | null;
}): BaseExcessResult {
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
  "missing_rate" | "missing_rate_unit" | "missing_pax" | "missing_minutes";

export type ServiceTotalResult =
  | {
      ok: true;
      totalMinor: bigint;
      extraPax: number;
      extraHours: number;
      /** Pax charged by a per-pax rate. */
      billedPax: number | null;
    }
  | { ok: false; reason: ServiceTotalFailure };

/**
 * Totals one service line. `rate` charges `basePriceMinor` per pax or per hour
 * (pro-rated by minute, half-up to whole centavos).
 * Other modes follow `calculateBaseExcessTotalMinor`.
 */
export function calculateServiceTotalMinor(
  input: Parameters<typeof calculateBaseExcessTotalMinor>[0] & {
    pricingMode: ServicePricingMode;
    rateUnit?: ServiceRateUnit | null;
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

  const total = { ok: true as const, extraPax: 0, extraHours: 0 };

  if (input.rateUnit === "pax") {
    if (input.pax === null) return { ok: false, reason: "missing_pax" };

    return {
      ...total,
      billedPax: input.pax,
      totalMinor: input.basePriceMinor * BigInt(input.pax),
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

/** Terms stored for one service in one package. */
export const packageServiceRowSchema = z
  .object({
    serviceId: z.string().uuid(),
    /** Checked: every pricing field below is empty and the service supplies it. */
    useStandaloneConfig: z.boolean(),
    pricingMode: z.enum(ACTIVE_SERVICE_PRICING_MODES).nullable(),
    rateUnit: serviceRateUnitSchema.nullable(),
    basePriceMinor: optionalMinor,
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

/** A saved row names the service version it is pinned to. */
export const packageServiceInputSchema = packageServiceRowSchema.extend({
  serviceVersionId: z.string().uuid(),
});

export type PackageServiceInput = z.infer<typeof packageServiceInputSchema>;

export const packageServiceCardSchema = packageServiceRowSchema.extend({
  addons: packageAddonsSchema.optional(),
  name: z.string(),
  slug: z.string(),
  imageUrl: z.string().nullable(),
  /** Terms of the pinned service version. */
  standalone: servicePricingTermsSchema,
});

export type PackageServiceCard = z.infer<typeof packageServiceCardSchema>;

/** Organizer and admin responses only. */
export const packageServiceVersionSchema = z.object({
  serviceVersionId: z.string().uuid(),
  versionNumber: z.number().int().positive(),
  /** Null when the pinned version is the latest. */
  latest: z
    .object({
      serviceVersionId: z.string().uuid(),
      versionNumber: z.number().int().positive(),
      standalone: servicePricingTermsSchema,
    })
    .nullable(),
});

export type PackageServiceVersion = z.infer<typeof packageServiceVersionSchema>;

/** The only place that picks between the service's terms and the package's. */
export function resolvePackageServiceTerms(
  standalone: ServicePricingTerms,
  row: PackageServiceRow,
) {
  if (row.useStandaloneConfig) {
    const metered = standalone.pricingMode === "base_excess";
    const includedPax = metered ? standalone.includedPax : null;
    const includedMinutes = metered ? standalone.includedMinutes : null;
    const extraPaxRateMinor =
      includedPax === null ? null : standalone.extraPaxRateMinor;
    const extraHourRateMinor =
      includedMinutes === null ? null : standalone.extraHourRateMinor;

    return {
      pricingMode: standalone.pricingMode,
      rateUnit:
        standalone.pricingMode === "rate"
          ? (standalone.rateUnit ?? null)
          : null,
      basePriceMinor: standalone.basePriceMinor,
      includedPax,
      includedMinutes,
      allowExtraGuests: extraPaxRateMinor !== null,
      allowExtraHours: extraHourRateMinor !== null,
      extraPaxRateMinor,
      extraHourRateMinor,
    };
  }

  // A "Rate only" row charges its extras at its own rate.
  const rate = (
    unit: ServiceRateUnit,
    allowed: boolean,
    stored: number | null,
  ) => {
    if (row.pricingMode !== "rate") return stored;

    return allowed && row.rateUnit === unit ? row.basePriceMinor : null;
  };

  return {
    pricingMode: row.pricingMode!,
    rateUnit: row.rateUnit,
    basePriceMinor: row.basePriceMinor!,
    includedPax: row.includedPax,
    includedMinutes: row.includedMinutes,
    allowExtraGuests: row.allowExtraGuests,
    allowExtraHours: row.allowExtraHours,
    extraPaxRateMinor: rate("pax", row.allowExtraGuests, row.extraPaxRateMinor),
    extraHourRateMinor: rate(
      "hour",
      row.allowExtraHours,
      row.extraHourRateMinor,
    ),
  };
}

export type ResolvedPackageServiceTerms = ReturnType<
  typeof resolvePackageServiceTerms
>;

export type PackageServiceTermsProblem = {
  field: keyof PackageServiceRow;
  message: string;
};

/**
 * Validates one row on its own. `pinned` is only read for the standalone case,
 * which a "Rate only" service cannot use.
 */
export function validatePackageServiceTerms(
  pinned: Pick<ServicePricingTerms, "pricingMode">,
  row: PackageServiceRow,
): PackageServiceTermsProblem[] {
  const problems: PackageServiceTermsProblem[] = [];

  const reject = (
    invalid: boolean,
    field: keyof PackageServiceRow,
    message: string,
  ) => {
    if (invalid) problems.push({ field, message });
  };

  const empty = (fields: (keyof PackageServiceRow)[], message: string) => {
    for (const field of fields)
      reject(row[field] !== null && row[field] !== false, field, message);
  };

  if (row.useStandaloneConfig) {
    reject(
      pinned.pricingMode === "rate",
      "useStandaloneConfig",
      'A "Rate only" service needs its own settings in a package.',
    );
    empty(
      [
        "pricingMode",
        "rateUnit",
        "basePriceMinor",
        "includedPax",
        "includedMinutes",
        "allowExtraGuests",
        "extraPaxRateMinor",
        "allowExtraHours",
        "extraHourRateMinor",
      ],
      "The service's standalone configuration cannot be changed here.",
    );

    return problems;
  }

  reject(row.pricingMode === null, "pricingMode", "Choose a pricing type.");
  reject(row.basePriceMinor === null, "basePriceMinor", "Enter the price.");

  if (row.pricingMode === "fixed")
    empty(
      [
        "rateUnit",
        "includedPax",
        "includedMinutes",
        "allowExtraGuests",
        "extraPaxRateMinor",
        "allowExtraHours",
        "extraHourRateMinor",
      ],
      "Fixed pricing has no included amounts or extras.",
    );

  if (row.pricingMode === "base_excess") {
    empty(["rateUnit"], "A rate unit only applies to rate pricing.");

    for (const [allowed, included, excess, unit, amount] of [
      [
        "allowExtraGuests",
        "includedPax",
        "extraPaxRateMinor",
        "guest",
        "guests",
      ],
      [
        "allowExtraHours",
        "includedMinutes",
        "extraHourRateMinor",
        "hour",
        "hours",
      ],
    ] as const) {
      reject(
        row[allowed] && row[included] === null,
        included,
        `Enter the included ${amount}.`,
      );
      reject(
        row[allowed] && row[excess] === null,
        excess,
        `Enter the extra ${unit} rate.`,
      );
      reject(
        !row[allowed] && row[excess] !== null,
        excess,
        `An extra ${unit} rate requires extra ${amount} to be enabled.`,
      );
    }
  }

  if (row.pricingMode === "rate") {
    reject(row.rateUnit === null, "rateUnit", "Choose how to charge.");
    reject(
      row.rateUnit === "pax" && row.includedPax === null,
      "includedPax",
      "Enter the included guests.",
    );
    reject(
      row.rateUnit === "hour" && row.includedMinutes === null,
      "includedMinutes",
      "Enter the included hours.",
    );

    if (row.rateUnit === "pax")
      empty(
        ["includedMinutes", "allowExtraHours"],
        "This rate only charges per guest.",
      );

    if (row.rateUnit === "hour")
      empty(
        ["includedPax", "allowExtraGuests"],
        "This rate only charges per hour.",
      );

    empty(
      ["extraPaxRateMinor", "extraHourRateMinor"],
      "Rate only extras are charged at the rate itself.",
    );
  }

  return problems;
}

/** Report prohibited extras without pricing them. */
export function packageServiceRequestProblems(
  terms: ResolvedPackageServiceTerms,
  request: { requestedPax?: number | null; requestedHours?: number | null },
): string[] {
  const errors: string[] = [];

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
