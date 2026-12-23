import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";
import {
  findCatalogServicesData,
  findCatalogVenueData,
} from "../../data/catalog/structured-catalog-references.js";
import { serviceError } from "../../utils/service-result.js";

export const error = (message: string, status: 400 | 404 | 409) =>
  serviceError(message, status);

export function nextUpdate(previous: Date) {
  return new Date(Math.max(Date.now(), previous.getTime() + 1));
}

export async function validatePackageStructuredData(
  trx: Transaction<DB>,
  content: Content,
  organizerId: string,
  existingVenueId?: string | null,
) {
  const venueId =
    content.venueId !== undefined ? content.venueId : (existingVenueId ?? null);

  if (content.venueIsOptional === true && !venueId)
    return error("A venue must be linked before it can be optional", 400);

  if (venueId) {
    const venue = await findCatalogVenueData(trx, organizerId, venueId);

    if (!venue || venue.archived_at)
      return error("Linked venue is unavailable", 400);
  }

  const serviceIds = [
    ...new Set(
      (content.contents?.inclusions ?? []).flatMap((item) =>
        item.type === "service" ? [item.service_id.toLowerCase()] : [],
      ),
    ),
  ];

  if (serviceIds.length) {
    const found = await findCatalogServicesData(trx, organizerId, serviceIds);

    const foundIds = new Set(found.map((row) => row.id.toLowerCase()));

    if (serviceIds.some((id) => !foundIds.has(id)))
      return error("An included service is unavailable", 400);
  }

  return null;
}
