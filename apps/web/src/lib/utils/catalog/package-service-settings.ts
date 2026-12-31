import type {
  PackageAddon,
  PackageServiceCard,
  PackageServiceInput,
  PackageServiceVersion,
  ServicePricingTerms,
} from "@event-management/contracts/catalog-service-terms";
import type { ServiceTermsDraft } from "./service-terms";

/** The values the shared pricing form edits. */
export type PricingDraft = Partial<ServiceTermsDraft> & {
  pricingChoice?: PricingType;
};

export function standaloneRow(
  serviceId: string,
  serviceVersionId: string,
  sortOrder: number,
): PackageServiceInput {
  return {
    serviceId,
    serviceVersionId,
    sortOrder,
    addPriceMinor: 0,
    useStandaloneConfig: true,
    pricingMode: null,
    rateUnit: null,
    basePriceMinor: null,
    includedPax: null,
    includedMinutes: null,
    allowExtraGuests: false,
    extraPaxRateMinor: null,
    allowExtraHours: false,
    extraHourRateMinor: null,
  };
}

export function ownRow(
  row: PackageServiceInput,
  terms: ServicePricingTerms,
): PackageServiceInput {
  const base = terms.pricingMode === "base_excess";
  const rate = terms.pricingMode === "rate";

  return {
    ...row,
    useStandaloneConfig: false,
    pricingMode: "base_excess",
    rateUnit: null,
    basePriceMinor: 0,
    includedPax: base ? terms.includedPax : null,
    includedMinutes: base ? terms.includedMinutes : null,
    allowExtraGuests: base
      ? terms.includedPax != null && terms.extraPaxRateMinor != null
      : rate && terms.rateUnit === "pax",
    extraPaxRateMinor: base
      ? terms.extraPaxRateMinor
      : rate && terms.rateUnit === "pax"
        ? terms.basePriceMinor
        : null,
    allowExtraHours: base
      ? terms.includedMinutes != null && terms.extraHourRateMinor != null
      : rate && terms.rateUnit === "hour",
    extraHourRateMinor: base
      ? terms.extraHourRateMinor
      : rate && terms.rateUnit === "hour"
        ? terms.basePriceMinor
        : null,
  };
}

export function addedRow(
  reference: {
    id: string;
    serviceVersionId: string;
    standalone: ServicePricingTerms;
  },
  sortOrder: number,
): PackageServiceInput {
  const row = standaloneRow(
    reference.id,
    reference.serviceVersionId,
    sortOrder,
  );

  return reference.standalone.pricingMode === "rate"
    ? ownRow(row, reference.standalone)
    : row;
}

export function updateToLatest(
  row: PackageServiceInput,
  latest: { serviceVersionId: string; standalone: ServicePricingTerms },
): PackageServiceInput {
  const moved = { ...row, serviceVersionId: latest.serviceVersionId };

  return row.useStandaloneConfig && latest.standalone.pricingMode === "rate"
    ? ownRow(moved, latest.standalone)
    : moved;
}

export function normalizeCustomRow(
  row: PackageServiceInput,
): PackageServiceInput {
  if (row.useStandaloneConfig) return row;

  const rate = row.pricingMode === "rate";

  return {
    ...row,
    pricingMode: "base_excess",
    rateUnit: null,
    basePriceMinor: 0,
    extraPaxRateMinor:
      rate && row.rateUnit === "pax" && row.allowExtraGuests
        ? row.basePriceMinor
        : row.extraPaxRateMinor,
    extraHourRateMinor:
      rate && row.rateUnit === "hour" && row.allowExtraHours
        ? row.basePriceMinor
        : row.extraHourRateMinor,
  };
}

/** What an included service charges for. */
export type PricingType = "fixed" | "pax" | "hour" | "both";

export const chargesUnit = (type: PricingType, unit: "pax" | "hour") =>
  type === unit || type === "both";

/**
 * The pricing type a row stands for. `picked` settles a base-plus-excess row
 * whose amounts are still empty, unless the row already charges another unit.
 */
export function pricingTypeOf(
  row: PackageServiceInput,
  picked?: PricingType,
): PricingType {
  if (row.pricingMode === "fixed") return "fixed";

  if (row.pricingMode === "rate") return row.rateUnit ?? "pax";

  const guests = row.includedPax !== null || row.allowExtraGuests;
  const hours = row.includedMinutes !== null || row.allowExtraHours;

  if (
    picked &&
    picked !== "fixed" &&
    (!guests || chargesUnit(picked, "pax")) &&
    (!hours || chargesUnit(picked, "hour"))
  )
    return picked;

  return guests && hours ? "both" : hours ? "hour" : "pax";
}

/** Writes the pricing form back to the row, clearing what the type does not use. */
export function applyPricing(
  row: PackageServiceInput,
  previous: PricingType,
  draft: PricingDraft,
): { row: PackageServiceInput; type: PricingType } {
  const mode = "base_excess";

  const type =
    draft.pricingChoice && draft.pricingChoice !== "fixed"
      ? draft.pricingChoice
      : previous === "fixed"
        ? "pax"
        : previous;

  const guests = chargesUnit(type, "pax");
  const hours = chargesUnit(type, "hour");
  // A unit that was not charged before starts with its extras allowed.
  const allowExtraGuests =
    guests && (row.allowExtraGuests || !chargesUnit(previous, "pax"));
  const allowExtraHours =
    hours && (row.allowExtraHours || !chargesUnit(previous, "hour"));

  return {
    type,
    row: {
      ...row,
      useStandaloneConfig: false,
      pricingMode: mode,
      rateUnit: null,
      basePriceMinor: 0,
      includedPax: guests ? (draft.includedPax ?? null) : null,
      includedMinutes: hours ? (draft.includedMinutes ?? null) : null,
      allowExtraGuests,
      extraPaxRateMinor: allowExtraGuests
        ? (draft.extraPaxRateMinor ?? null)
        : null,
      allowExtraHours,
      extraHourRateMinor: allowExtraHours
        ? (draft.extraHourRateMinor ?? null)
        : null,
    },
  };
}

type SavedService = PackageServiceCard & Partial<PackageServiceVersion>;

/** Terms of the version a row pins, plus the newer one when it is behind. */
export function pinnedService(
  row: PackageServiceInput,
  saved?: SavedService,
  reference?: {
    serviceVersionId: string;
    standalone: ServicePricingTerms;
    addons?: PackageAddon[];
  },
): {
  terms?: ServicePricingTerms;
  addons?: PackageAddon[];
  versionNumber?: number;
  latest?: PackageServiceVersion["latest"];
} {
  if (saved?.serviceVersionId === row.serviceVersionId)
    return {
      terms: saved.standalone,
      addons: saved.addons,
      versionNumber: saved.versionNumber,
      latest: saved.latest,
    };

  if (saved?.latest?.serviceVersionId === row.serviceVersionId)
    return {
      terms: saved.latest.standalone,
      addons:
        saved.latest.addons ??
        (reference?.serviceVersionId === row.serviceVersionId
          ? reference.addons
          : undefined),
      versionNumber: saved.latest.versionNumber,
    };

  return {
    terms: reference?.standalone,
    addons:
      reference?.serviceVersionId === row.serviceVersionId
        ? reference.addons
        : undefined,
  };
}
