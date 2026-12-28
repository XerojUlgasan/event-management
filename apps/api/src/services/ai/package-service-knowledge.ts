import {
  resolvePackageServiceTerms,
  type ServiceRateUnit,
} from "@event-management/contracts/catalog-service-terms";
import type { loadPackageServices } from "../../data/packages/load-package-services.js";

type Row = Awaited<ReturnType<typeof loadPackageServices>>[number];
const minor = (value: string | null) => (value === null ? null : Number(value));

export function packageServiceKnowledge(row: Row) {
  const terms = resolvePackageServiceTerms(
    {
      pricingMode: row.pricing_mode,
      basePriceMinor: minor(row.base_price_minor) ?? 0,
      rateUnit: row.rate_unit as ServiceRateUnit | null,
      includedPax: row.service_included_pax,
      includedMinutes: row.service_included_minutes,
      extraPaxRateMinor: minor(row.service_extra_pax_rate_minor),
      extraHourRateMinor: minor(row.service_extra_hour_rate_minor),
      minimumPax: row.minimum_pax,
      maximumPax: row.maximum_pax,
      maximumMinutes: row.maximum_minutes,
    },
    {
      serviceId: row.service_id,
      includedPax: row.included_pax,
      includedMinutes: row.included_minutes,
      allowExtraGuests: row.allow_extra_guests,
      allowExtraHours: row.allow_extra_hours,
      extraPaxRateMinor: minor(row.extra_pax_rate_minor),
      extraHourRateMinor: minor(row.extra_hour_rate_minor),
      sortOrder: row.sort_order,
    },
  );
  return { serviceId: row.service_id, name: row.name, ...terms };
}

export function packageServiceKnowledgeLine(row: Row) {
  const t = packageServiceKnowledge(row);
  const fee = (allowed: boolean, rate: number | null) =>
    !allowed
      ? "not available"
      : rate === null
        ? "price on request"
        : `PHP ${rate / 100}`;
  const name = t.name
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/g, "\\$&");
  return `Included service: ${name} — guests: ${t.includedPax ?? "not applicable"} — minutes: ${t.includedMinutes ?? "not applicable"} — extra guest: ${fee(t.allowExtraGuests, t.extraPaxRateMinor)} — extra hour: ${fee(t.allowExtraHours, t.extraHourRateMinor)}`;
}
