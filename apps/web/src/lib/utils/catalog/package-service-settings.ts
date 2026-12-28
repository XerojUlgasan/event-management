import type {
  PackageServiceInput,
  ServicePricingTerms,
} from "@event-management/contracts/catalog-service-terms";

export function standaloneRow(
  serviceId: string,
  serviceVersionId: string,
  sortOrder: number,
): PackageServiceInput {
  return {
    serviceId,
    serviceVersionId,
    sortOrder,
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
    pricingMode: terms.pricingMode,
    rateUnit: rate ? terms.rateUnit ?? null : null,
    basePriceMinor: terms.basePriceMinor,
    includedPax: base ? terms.includedPax : null,
    includedMinutes: base ? terms.includedMinutes : null,
    allowExtraGuests: base
      ? terms.includedPax != null && terms.extraPaxRateMinor != null
      : rate && terms.rateUnit === "pax",
    extraPaxRateMinor: base ? terms.extraPaxRateMinor : null,
    allowExtraHours: base
      ? terms.includedMinutes != null && terms.extraHourRateMinor != null
      : rate && terms.rateUnit === "hour",
    extraHourRateMinor: base ? terms.extraHourRateMinor : null,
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

export function applyPricing(
  row: PackageServiceInput,
  chosenUnit: "pax" | "hour" | "both",
  draft: Pick<
    ServicePricingTerms,
    | "pricingMode"
    | "rateUnit"
    | "basePriceMinor"
    | "includedPax"
    | "includedMinutes"
    | "extraPaxRateMinor"
    | "extraHourRateMinor"
  >,
): PackageServiceInput {
  const rate = draft.pricingMode === "rate";
  const base = draft.pricingMode === "base_excess";
  const changed = row.pricingMode !== draft.pricingMode || row.rateUnit !== draft.rateUnit || row.includedPax !== draft.includedPax || row.includedMinutes !== draft.includedMinutes;
  const guests = base
    ? chosenUnit === "pax" || chosenUnit === "both"
      ? changed ? true : row.allowExtraGuests
      : false
    : rate && draft.rateUnit === "pax" && row.allowExtraGuests;
  const hours = base
    ? chosenUnit === "hour" || chosenUnit === "both"
      ? changed ? true : row.allowExtraHours
      : false
    : rate && draft.rateUnit === "hour" && row.allowExtraHours;
  return {
    ...row,
    useStandaloneConfig: false,
    pricingMode: draft.pricingMode,
    rateUnit: rate ? draft.rateUnit ?? null : null,
    basePriceMinor: draft.basePriceMinor,
    includedPax:
      base || (rate && draft.rateUnit === "pax") ? draft.includedPax : null,
    includedMinutes:
      base || (rate && draft.rateUnit === "hour")
        ? draft.includedMinutes
        : null,
    allowExtraGuests: guests,
    allowExtraHours: hours,
    extraPaxRateMinor: base && guests ? draft.extraPaxRateMinor : null,
    extraHourRateMinor: base && hours ? draft.extraHourRateMinor : null,
  };
}
