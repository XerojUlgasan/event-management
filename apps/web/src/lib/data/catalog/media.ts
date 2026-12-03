import type { CatalogMedia } from "@event-management/contracts/catalog";
import { publicApiUrl, request } from "../../http/request";

export const uploadCatalogMedia = (file: File, organizerSlug?: string) => {
  const body = new FormData();
  body.set("file", file);

  return request<CatalogMedia>(
    "/admin/catalog-media",
    body,
    undefined,
    "POST",
    organizerSlug ? { "X-Organizer-Slug": organizerSlug } : undefined,
  );
};

export const deleteCatalogMedia = (id: string, organizerSlug?: string) =>
  request<void>(
    `/admin/catalog-media/${encodeURIComponent(id)}`,
    undefined,
    undefined,
    "DELETE",
    organizerSlug ? { "X-Organizer-Slug": organizerSlug } : undefined,
  );

export const catalogMediaSrc = (url: string) => {
  if (!url.startsWith("/v1/")) return url;

  return `${publicApiUrl}${url.slice("/v1".length)}`;
};
