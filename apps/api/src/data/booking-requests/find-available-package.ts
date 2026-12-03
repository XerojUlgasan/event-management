import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { legacyOrganizerId } from "../organizers/legacy-scope.js";

export const findAvailablePackageData = (
  db: Transaction<DB>,
  packageId: string,
  organizerId?: string,
) =>
  db
    .selectFrom("packages")
    .selectAll()
    .where("id", "=", packageId)
    .where("organizer_id", "=", organizerId ?? legacyOrganizerId)
    .where("package_type", "=", "catalog")
    .where("archived_at", "is", null)
    .forUpdate()
    .executeTakeFirst();
