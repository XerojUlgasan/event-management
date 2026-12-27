import { currentCatalog } from "../catalog/catalog-version.js";
import { initialOrganizerId } from "../../constants/organizers.js";
import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export const findAvailablePackageData = (
  db: Transaction<DB>,
  packageId: string,
  organizerId = initialOrganizerId,
  publishedOnly = false,
) =>
  db
    .selectFrom(currentCatalog("packages", "packages"))
    .selectAll()
    .where("id", "=", packageId)
    .where("organizer_id", "=", organizerId)
    .where("package_type", "=", "catalog")
    .where("archived_at", "is", null)
    .$if(publishedOnly, (query) => query.where("published_at", "is not", null))
    .forUpdate()
    .executeTakeFirst();
