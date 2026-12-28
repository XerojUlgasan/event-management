import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import {
  validatePackageServiceTerms,
  type PackageServiceRow,
  type ServicePricingTerms,
} from "@event-management/contracts/catalog-service-terms";
import type { Content } from "../../controllers/packages/schemas.js";
import {
  findCatalogVenueData,
  lockAvailableServicesData,
} from "../../data/catalog/structured-catalog-references.js";
import { serviceError } from "../../utils/service-result.js";

export const error = (message: string, status: 400 | 404 | 409) =>
  serviceError(message, status);

export function nextUpdate(previous: Date) {
  return new Date(Math.max(Date.now(), previous.getTime() + 1));
}

/** Validate each package term against the current service and tenant. */
export async function validateIncludedServices(
  trx: Transaction<DB>,
  rows: PackageServiceRow[] | undefined,
  organizerId: string,
  existing: PackageServiceRow[] = [],
) {
  if (rows === undefined) return null;

  const kept = new Set(existing.map((row) => row.serviceId.toLowerCase()));

  const ids = rows.map((row) => row.serviceId.toLowerCase());

  if (!ids.length) return null;

  const available = await lockAvailableServicesData(trx, organizerId, ids);

  const services = new Map(
    available.map((service) => [service.id.toLowerCase(), service]),
  );

  for (const [index, row] of rows.entries()) {
    const service = services.get(row.serviceId.toLowerCase());

    if (
      !service ||
      (service.archived_at && !kept.has(row.serviceId.toLowerCase()))
    ) {
      return error(
        `services.${index}.serviceId: An included service is unavailable`,
        400,
      );
    }

    const terms: ServicePricingTerms = {
      pricingMode: service.pricing_mode as ServicePricingTerms["pricingMode"],
      rateUnit: service.rate_unit as ServicePricingTerms["rateUnit"],
      basePriceMinor: Number(service.base_price_minor),
      includedPax: service.included_pax,
      includedMinutes: service.included_minutes,
      maximumPax: service.maximum_pax,
      maximumMinutes: service.maximum_minutes,
      minimumPax: service.minimum_pax,
      extraPaxRateMinor:
        service.extra_pax_rate_minor === null
          ? null
          : Number(service.extra_pax_rate_minor),
      extraHourRateMinor:
        service.extra_hour_rate_minor === null
          ? null
          : Number(service.extra_hour_rate_minor),
    };
    const problem = validatePackageServiceTerms(terms, row)[0];

    if (problem) {
      const field = /extra.*hour/i.test(problem)
        ? "extraHourRateMinor"
        : /extra.*guest/i.test(problem)
          ? "extraPaxRateMinor"
          : /minutes|hours/i.test(problem)
            ? "includedMinutes"
            : "includedPax";

      return {
        ...error(problem, 400),
        fieldErrors: { [`services.${row.serviceId}.${field}`]: problem },
      };
    }
  }

  return null;
}

export async function validatePackageStructuredData(
  trx: Transaction<DB>,
  content: Content,
  organizerId: string,
  existing?: { venueId: string | null; services: PackageServiceRow[] },
) {
  const venueId =
    content.venueId !== undefined
      ? content.venueId
      : (existing?.venueId ?? null);

  if (content.venueIsOptional === true && !venueId)
    return error("A venue must be linked before it can be optional", 400);

  if (venueId) {
    const venue = await findCatalogVenueData(trx, organizerId, venueId);

    if (!venue || venue.archived_at)
      return error("Linked venue is unavailable", 400);
  }

  return validateIncludedServices(
    trx,
    content.services,
    organizerId,
    existing?.services,
  );
}
