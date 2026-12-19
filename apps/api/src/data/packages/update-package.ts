import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";
import { packageColumns } from "./create-package.js";

export function updatePackageData(
  db: Transaction<DB>,
  id: string,
  content: Content,
  slug: string,
  now: Date,
  organizerId?: string,
) {
  return db
    .updateTable("packages")
    .set({ ...packageColumns(content, slug), updated_at: now })
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) =>
      query.where("organizer_id", "=", organizerId!),
    )
    .returningAll()
    .executeTakeFirstOrThrow();
}
