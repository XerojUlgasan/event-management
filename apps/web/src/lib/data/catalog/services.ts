import { serviceContentForSave } from "../../utils/catalog/service-terms";
import type { PublicCatalogPageQuery } from "@event-management/contracts/catalog-filters";
import type { ServiceContent } from "@event-management/contracts/catalog";
import { request } from "../../http/request";
import { pageQuery, type CatalogPageQuery } from "./page-query";

export type { ServiceContent } from "@event-management/contracts/catalog";

export type PublicService = ServiceContent & {
  imageUrl: string | null;
  id: string;
  slug: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
};

export type AdminService = PublicService;

export const getAdminServices = (page?: CatalogPageQuery) =>
  request<{
    services: AdminService[];
    nextCursor: string | null;
    counts: { active: number; archived: number; filtered: number };
  }>(`/admin/services${pageQuery(page)}`);

export const getServices = (page?: PublicCatalogPageQuery) =>
  request<{ services: PublicService[]; nextCursor: string | null }>(
    `/services${pageQuery(page)}`,
  );

export const getService = (id: string) =>
  request<PublicService>(`/services/${encodeURIComponent(id)}`);

export const getAdminService = (id: string) =>
  request<AdminService>(`/admin/services/${encodeURIComponent(id)}`);

export const createService = (
  content: ServiceContent,
  thumbnailMediaId?: string | null,
) =>
  request<AdminService>("/admin/services", {
    ...serviceContentForSave(content),
    ...(thumbnailMediaId !== undefined ? { thumbnailMediaId } : {}),
  });

export const updateService = (
  id: string,
  content: ServiceContent,
  expectedUpdatedAt: string,
  thumbnailMediaId?: string | null,
) =>
  request<AdminService>(
    `/admin/services/${encodeURIComponent(id)}`,
    {
      ...serviceContentForSave(content),
      expectedUpdatedAt,
      ...(thumbnailMediaId !== undefined ? { thumbnailMediaId } : {}),
    },
    undefined,
    "PATCH",
  );

export const archiveService = (id: string, organizerSlug?: string) =>
  request<AdminService>(
    `/admin/organizer-catalog/services/${encodeURIComponent(id)}/archive`,
    {},
    undefined,
    "POST",
    organizerSlug ? { "X-Organizer-Slug": organizerSlug } : undefined,
  );

export const deleteService = (id: string, organizerSlug?: string) =>
  request<void>(
    `/admin/organizer-catalog/services/${encodeURIComponent(id)}`,
    undefined,
    undefined,
    "DELETE",
    organizerSlug ? { "X-Organizer-Slug": organizerSlug } : undefined,
  );
