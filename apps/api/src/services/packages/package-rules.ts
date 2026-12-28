import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import {
  validatePackageServiceTerms,
  type PackageServiceInput,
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

type PinnedService = Pick<
  PackageServiceInput,
  "serviceId" | "serviceVersionId"
>;

/**
 * Validates package terms for one organizer. A row may name the version this
 * package already pins or the service's latest one.
 */
export async function validateIncludedServices(
  trx: Transaction<DB>,
  rows: PackageServiceInput[] | undefined,
  organizerId: string,
  existing: PinnedService[] = [],
) {
  if (!rows?.length) return null;

  const pins = new Map(
    existing.map((row) => [
      row.serviceId.toLowerCase(),
      row.serviceVersionId.toLowerCase(),
    ]),
  );

  const available = await lockAvailableServicesData(
    trx,
    organizerId,
    rows.map((row) => row.serviceId.toLowerCase()),
  );

  const services = new Map(
    available.map((service) => [service.id.toLowerCase(), service]),
  );

  for (const [index, row] of rows.entries()) {
    const id = row.serviceId.toLowerCase();
    const service = services.get(id);

    if (!service || (service.archived_at && !pins.has(id))) {
      return error(
        `services.${index}.serviceId: An included service is unavailable`,
        400,
      );
    }

    const version = row.serviceVersionId.toLowerCase();

    if (
      version !== pins.get(id) &&
      version !== service.version_id.toLowerCase()
    )
      return error("Service changed. Refresh and try again", 409);

    const pinned = await trx
      .selectFrom("service_versions")
      .select("pricing_mode")
      .where("id", "=", version)
      .executeTakeFirstOrThrow();
    const problem = validatePackageServiceTerms(
      { pricingMode: pinned.pricing_mode },
      row,
    )[0];

    if (problem) {
      return {
        ...error(problem.message, 400),
        fieldErrors: {
          [`services.${row.serviceId}.${problem.field}`]: problem.message,
        },
      };
    }
  }

  return null;
}

export async function validatePackageStructuredData(
  trx: Transaction<DB>,
  content: Content,
  organizerId: string,
  existing?: { venueId: string | null; services: PinnedService[] },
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
