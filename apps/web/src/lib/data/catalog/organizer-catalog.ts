import { serviceContentForSave } from "../../utils/catalog/service-terms";
import type {
  AdminVenue,
  OrganizerCatalog,
  VenueEventLimit,
  VenueInput,
  VenueLookupResult,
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

export const lookupVenueAddress = (slug: string, address: string) =>
  request<VenueLookupResult>(
    "/admin/venues/lookup",
    { address },
    undefined,
    "POST",
    scope(slug),
  );

export const getAdminVenue = (slug: string, id: string) =>
  request<AdminVenue>(
    `/admin/venues/${encodeURIComponent(id)}`,
    undefined,
    undefined,
    "GET",
    scope(slug),
  );

export const archiveAdminVenue = (slug: string, id: string) =>
  request<AdminVenue>(
    `/admin/venues/${encodeURIComponent(id)}/archive`,
    {},
    undefined,
    "POST",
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

export const archiveAdminOrganizerPackage = (slug: string, id: string) =>
  request<AdminPackage>(
    `/admin/organizer-catalog/packages/${encodeURIComponent(id)}/archive`,
    {},
    undefined,
    "POST",
    scope(slug),
  );

export const deleteAdminOrganizerPackage = (slug: string, id: string) =>
  request<void>(
    `/admin/organizer-catalog/packages/${encodeURIComponent(id)}`,
    undefined,
    undefined,
    "DELETE",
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
      ...serviceContentForSave(content),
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
  confirmedPackageIds?: string[],
) =>
  request<AdminService>(
    `/admin/organizer-catalog/services/${encodeURIComponent(id)}`,
    {
      ...serviceContentForSave(content),
      expectedUpdatedAt,
      ...(confirmedPackageIds ? { confirmedPackageIds } : {}),
      ...(thumbnailMediaId !== undefined ? { thumbnailMediaId } : {}),
    },
    undefined,
    "PUT",
    scope(slug),
  );

export const archiveAdminOrganizerService = (slug: string, id: string) =>
  request<AdminService>(
    `/admin/organizer-catalog/services/${encodeURIComponent(id)}/archive`,
    {},
    undefined,
    "POST",
    scope(slug),
  );

export const deleteAdminOrganizerService = (slug: string, id: string) =>
  request<void>(
    `/admin/organizer-catalog/services/${encodeURIComponent(id)}`,
    undefined,
    undefined,
    "DELETE",
    scope(slug),
  );

export const getVenueEventLimit = (slug: string, id: string) =>
  request<VenueEventLimit>(
    `/admin/venues/${encodeURIComponent(id)}/event-limit`,
    undefined,
    undefined,
    "GET",
    scope(slug),
  );

export const setVenueEventLimit = (
  slug: string,
  id: string,
  maxSimultaneousEvents: number | null,
) =>
  request<VenueEventLimit>(
    `/admin/venues/${encodeURIComponent(id)}/event-limit`,
    { maxSimultaneousEvents },
    undefined,
    "PUT",
    scope(slug),
  );
