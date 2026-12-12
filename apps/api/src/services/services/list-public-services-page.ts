import { createPage } from "@event-management/contracts/pagination";
import { catalogFilterScope } from "@event-management/contracts/catalog-filters";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { listPublicServicesPageData } from "../../data/services/list-public-services-page.js";
import {
  catalogCursor,
  type CatalogListOptions,
} from "../../utils/catalog-pagination.js";
import { resolvePublicCatalogPageSections } from "../catalog-canvas/read-catalog-sections.js";
import { publicDto } from "./service-response.js";

export async function listPublicServicesPageService(
  db: Kysely<DB>,
  options: CatalogListOptions,
  bookingOrganizerId?: string,
) {
  const catalogScope = catalogFilterScope("services", options);
  const filterScope = bookingOrganizerId
    ? `${catalogScope}:booking:${bookingOrganizerId}`
    : catalogScope;
  const scope = options.search
    ? `${filterScope}:search:${options.search}`
    : filterScope;
  const { position, cursorFor } = catalogCursor(options.cursor, scope);
  const rows = await listPublicServicesPageData(
    db,
    options,
    position,
    bookingOrganizerId,
  );
  const page = createPage(rows, options.limit, cursorFor);

  const sections = await resolvePublicCatalogPageSections(db, page.items);

  return {
    services: await Promise.all(
      page.items.map((row, index) => publicDto(db, row, sections[index])),
    ),
    nextCursor: page.nextCursor,
  };
}
