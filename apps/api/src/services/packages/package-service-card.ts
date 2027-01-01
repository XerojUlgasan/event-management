import {
  resolvePackageServiceTerms,
  packageAddonsSchema,
  type PackageServiceCard,
  type PackageServiceInput,
  type PackageServiceVersion,
  type ServicePricingTerms,
} from "@event-management/contracts/catalog-service-terms";
import type { loadPackageServices } from "../../data/packages/load-package-services.js";

type LoadedPackageService = Awaited<
  ReturnType<typeof loadPackageServices>
>[number];

const amount = (value: string | null) =>
  value === null ? null : Number(value);

const pinnedTerms = (row: LoadedPackageService): ServicePricingTerms => ({
  pricingMode: row.service_pricing_mode,
  rateUnit: row.service_rate_unit as ServicePricingTerms["rateUnit"],
  basePriceMinor: Number(row.service_base_price_minor),
  includedPax: row.service_included_pax,
  includedMinutes: row.service_included_minutes,
  extraPaxRateMinor: amount(row.service_extra_pax_rate_minor),
  extraHourRateMinor: amount(row.service_extra_hour_rate_minor),
});

const latestTerms = (row: LoadedPackageService): ServicePricingTerms => ({
  pricingMode: row.latest_pricing_mode,
  rateUnit: row.latest_rate_unit as ServicePricingTerms["rateUnit"],
  basePriceMinor: Number(row.latest_base_price_minor),
  includedPax: row.latest_included_pax,
  includedMinutes: row.latest_included_minutes,
  extraPaxRateMinor: amount(row.latest_extra_pax_rate_minor),
  extraHourRateMinor: amount(row.latest_extra_hour_rate_minor),
});

/** A stored row in the shape a package save takes, pin included. */
export const packageServiceInput = (
  row: LoadedPackageService,
): PackageServiceInput => ({
  serviceId: row.service_id,
  serviceVersionId: row.service_version_id,
  addPriceMinor: Number(row.add_price_minor),
  useStandaloneConfig: row.use_standalone_config,
  pricingMode: row.pricing_mode,
  rateUnit: row.rate_unit as PackageServiceInput["rateUnit"],
  basePriceMinor: amount(row.base_price_minor),
  includedPax: row.included_pax,
  includedMinutes: row.included_minutes,
  allowExtraGuests: row.allow_extra_guests,
  extraPaxRateMinor: amount(row.extra_pax_rate_minor),
  allowExtraHours: row.allow_extra_hours,
  extraHourRateMinor: amount(row.extra_hour_rate_minor),
  sortOrder: row.sort_order,
});

/** The price terms that apply to an included service. */
export const packageServiceTerms = (row: LoadedPackageService) =>
  resolvePackageServiceTerms(pinnedTerms(row), packageServiceInput(row));

/** Safe for public responses: it names no version. */
export const packageServiceCard = (
  row: LoadedPackageService,
): PackageServiceCard => {
  const { serviceVersionId: _pin, ...terms } = packageServiceInput(row);

  return {
    ...terms,
    name: row.name,
    slug: row.slug,
    imageUrl: row.thumbnail_media_id
      ? `/v1/catalog-media/${row.thumbnail_media_id}`
      : null,
    standalone: pinnedTerms(row),
    addons: packageAddonsSchema.safeParse(row.service_addons).success
      ? packageAddonsSchema.parse(row.service_addons)
      : [],
  };
};

export const packageServiceVersion = (
  row: LoadedPackageService,
): PackageServiceVersion => ({
  serviceVersionId: row.service_version_id,
  versionNumber: row.service_version_no,
  latest:
    row.latest_version_id === row.service_version_id
      ? null
      : {
          serviceVersionId: row.latest_version_id,
          versionNumber: row.latest_version_no,
          standalone: latestTerms(row),
          addons: packageAddonsSchema.safeParse(row.latest_addons).data ?? [],
        },
});
