import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { PackageContents } from "@event-management/contracts/catalog-service-terms";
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

const serviceIds = (contents: PackageContents | undefined) =>
  (contents?.inclusions ?? []).flatMap((item) =>
    item.type === "service" ? [item.service_id.toLowerCase()] : [],
  );

/** Services the package already includes stay valid; new ones must be active. */
export async function validateIncludedServices(
  trx: Transaction<DB>,
  contents: PackageContents | undefined,
  organizerId: string,
  existing?: PackageContents,
) {
  const kept = new Set(serviceIds(existing));

  const ids = [...new Set(serviceIds(contents ?? existing))];

  const added = ids.filter((id) => !kept.has(id));

  if (!ids.length) return null;

  const available = await lockAvailableServicesData(trx, organizerId, ids);

  const found = new Set(available.map(({ id }) => id.toLowerCase()));

  if (added.some((id) => !found.has(id)))
    return error("An included service is unavailable", 400);

  if (available.some((service) => service.pricing_mode === "rate"))
    return error("Needs a base price to be included in a package", 400);

  return null;
}

export async function validatePackageStructuredData(
  trx: Transaction<DB>,
  content: Content,
  organizerId: string,
  existing?: { venueId: string | null; contents: PackageContents },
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
    content.contents,
    organizerId,
    existing?.contents,
  );
}
