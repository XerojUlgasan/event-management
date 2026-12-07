import { createPage } from "@event-management/contracts/pagination";
import { catalogFilterScope } from "@event-management/contracts/catalog-filters";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { listPublicPackagesPageData } from "../../data/packages/list-public-packages-page.js";
import {
  catalogCursor,
  type CatalogListOptions,
} from "../../utils/catalog-pagination.js";
import { resolvePublicCatalogPageSections } from "../catalog-canvas/read-catalog-sections.js";
import { packageDto } from "./package-response.js";

export async function listPublicPackagesPageService(
  db: Kysely<DB>,
  options: CatalogListOptions,
  organizerId?: string,
) {
  const catalogScope = catalogFilterScope("packages", options);
  const filterScope = organizerId
    ? `${catalogScope}:organizer:${organizerId}`
    : catalogScope;
  const scope = options.search
    ? `${filterScope}:search:${options.search}`
    : filterScope;
  const { position, cursorFor } = catalogCursor(options.cursor, scope);

  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .execute(async (trx) => {
      const rows = await listPublicPackagesPageData(
        trx,
        options,
        position,
        organizerId,
      );
      const page = createPage(rows, options.limit, cursorFor);

      const sections = await resolvePublicCatalogPageSections(trx, page.items);

      return {
        packages: await Promise.all(
          page.items.map((row, index) =>
            packageDto(trx, row, true, sections[index]),
          ),
        ),
        nextCursor: page.nextCursor,
      };
    });
}
