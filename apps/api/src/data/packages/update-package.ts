import { sql, type Selectable, type Transaction } from "kysely";
import type { DB, Packages } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";
import { packageColumns } from "./create-package.js";

export async function updatePackageData(
  db: Transaction<DB>,
  id: string,
  content: Content,
  slug: string,
  now: Date,
  organizerId?: string,
  current?: Selectable<Packages>,
) {
  const values = packageColumns(content, slug);

  const update = db
    .updateTable("packages")
    .set({ ...values, updated_at: now })
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) =>
      query.where("organizer_id", "=", organizerId!),
    )
    .returningAll();

  if (!current) return update.executeTakeFirstOrThrow();

  // Avoid changing the pricing revision when all supplied values match.
  const columns = Object.keys(values) as (keyof typeof values)[];

  const changed = await update
    .where(({ ref, or }) =>
      or(
        columns.map(
          (column) =>
            sql<boolean>`${ref(column)} IS DISTINCT FROM ${values[column]}`,
        ),
      ),
    )
    .executeTakeFirst();

  return changed ?? current;
}
