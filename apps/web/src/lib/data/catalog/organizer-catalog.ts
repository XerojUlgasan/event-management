import type { ServicePricing } from "@event-management/contracts/catalog";
import type {
  AdminVenue,
  OrganizerCatalog,
  OrganizerCatalogItem,
  VenueInput,
} from "@event-management/contracts/organizer-catalog";
import { request } from "../../http/request";
import type { AdminPackage, PackageContent } from "./packages";
import type { AdminService, ServiceContent } from "./services";

const scope = (slug: string) => ({ "X-Organizer-Slug": slug });

export const listAdminOrganizerCatalog = (slug: string) =>
  request<OrganizerCatalog>(
    "/admin/organizer-catalog",
    undefined,
    undefined,
    "GET",
    scope(slug),
  );

export function organizerServicePricing(
  service: OrganizerCatalogItem,
): ServicePricing {
  return {
    fixedPricePesos: service.pricePesos,
    hourlyRatePesos: service.hourlyRatePesos,
    includedHours: service.includedHours,
  };
}

export async function getOrganizerServicePricing(
  slug: string,
  id: string,
): Promise<ServicePricing> {
  const { items } = await listAdminOrganizerCatalog(slug);

  const service = items.find(
    (item) =>
      item.id === id && item.collection === "services" && !item.archivedAt,
  );

  if (!service) throw new Error("Service pricing is unavailable.");

  return organizerServicePricing(service);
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

export const getAdminOrganizerPackage = (slug: string, id: string) =>
  request<AdminPackage>(
    `/admin/organizer-catalog/packages/${encodeURIComponent(id)}`,
    undefined,
    undefined,
    "GET",
    scope(slug),
  );

export const createAdminOrganizerPackage = (
  slug: string,
  content: PackageContent,
  thumbnailMediaId?: string | null,
) =>
  request<AdminPackage>(
    "/admin/organizer-catalog/packages",
    {
      ...content,
      ...(thumbnailMediaId !== undefined ? { thumbnailMediaId } : {}),
    },
    undefined,
    "POST",
    scope(slug),
  );

export const updateAdminOrganizerPackage = (
  slug: string,
  id: string,
  content: PackageContent,
  expectedUpdatedAt: string,
  thumbnailMediaId?: string | null,
) =>
  request<AdminPackage>(
    `/admin/organizer-catalog/packages/${encodeURIComponent(id)}`,
    {
      ...content,
      expectedUpdatedAt,
      ...(thumbnailMediaId !== undefined ? { thumbnailMediaId } : {}),
    },
    undefined,
    "PUT",
    scope(slug),
  );

export const getAdminOrganizerService = (slug: string, id: string) =>
  request<AdminService>(
    `/admin/organizer-catalog/services/${encodeURIComponent(id)}`,
    undefined,
    undefined,
    "GET",
    scope(slug),
  );

export const createAdminOrganizerService = (
  slug: string,
  content: ServiceContent,
  thumbnailMediaId?: string | null,
) =>
  request<AdminService>(
    "/admin/organizer-catalog/services",
    {
      ...content,
      ...(thumbnailMediaId !== undefined ? { thumbnailMediaId } : {}),
    },
    undefined,
    "POST",
    scope(slug),
  );

export const updateAdminOrganizerService = (
  slug: string,
  id: string,
  content: ServiceContent,
  expectedUpdatedAt: string,
  thumbnailMediaId?: string | null,
) =>
  request<AdminService>(
    `/admin/organizer-catalog/services/${encodeURIComponent(id)}`,
    {
      ...content,
      expectedUpdatedAt,
      ...(thumbnailMediaId !== undefined ? { thumbnailMediaId } : {}),
    },
    undefined,
    "PUT",
    scope(slug),
  );
