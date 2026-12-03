import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export const findAvailablePackageData = (
  db: Transaction<DB>,
  packageId: string,
  organizerId?: string,
) =>
  db
    .selectFrom("packages")
    .selectAll()
    .where("id", "=", packageId)
    .where(
      "organizer_id",
      "=",
      organizerId ?? sql<string>`current_setting('clemora.organizer_id')::uuid`,
    )
    .where("package_type", "=", "catalog")
    .where("archived_at", "is", null)
    .forUpdate()
    .executeTakeFirst();
