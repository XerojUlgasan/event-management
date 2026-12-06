import { servicePricingSchema } from "@event-management/contracts/catalog-service-terms";
import type {
  AdminVenue,
  OrganizerCatalog,
  VenueInput,
} from "@event-management/contracts/organizer-catalog";
import { request } from "../../http/request";

const scope = (slug: string) => ({ "X-Organizer-Slug": slug });

export const listAdminOrganizerCatalog = (slug: string) =>
  request<OrganizerCatalog>(
    "/admin/organizer-catalog",
    undefined,
    undefined,
    "GET",
    scope(slug),
  );

export async function getOrganizerServicePricing(slug: string, id: string) {
  const { items } = await listAdminOrganizerCatalog(slug);

  const service = items.find(
    (item) =>
      item.id === id && item.collection === "services" && !item.archivedAt,
  );

  if (!service) throw new Error("Service pricing is unavailable.");

  return servicePricingSchema.parse({
    fixedPricePesos: service.pricePesos,
    hourlyRatePesos: service.hourlyRatePesos,
    includedHours: service.includedHours,
  });
}

export const getAdminVenue = (slug: string, id: string) =>
  request<AdminVenue>(
    `/admin/venues/${encodeURIComponent(id)}`,
    undefined,
    undefined,
    "GET",
    scope(slug),
  );

export const saveAdminVenue = (
  slug: string,
  input: VenueInput,
  edit?: { id: string; expectedUpdatedAt: string },
) =>
  edit
    ? request<AdminVenue>(
        `/admin/venues/${encodeURIComponent(edit.id)}`,
        { ...input, expectedUpdatedAt: edit.expectedUpdatedAt },
        undefined,
        "PUT",
        scope(slug),
      )
    : request<AdminVenue>(
        "/admin/venues",
        input,
        undefined,
        "POST",
        scope(slug),
      );
