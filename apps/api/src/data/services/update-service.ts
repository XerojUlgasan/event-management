import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { ServiceContent } from "../../controllers/services/schemas.js";
import { columns } from "./service-columns.js";

export const updateServiceData = (
  db: Transaction<DB>,
  id: string,
  data: ServiceContent,
  slug: string,
  now: Date,
  organizerId?: string,
) =>
  db
    .updateTable("services")
    .set({ ...columns(data, slug), updated_at: now })
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) =>
      query.where("organizer_id", "=", organizerId!),
    )
    .returningAll()
    .executeTakeFirstOrThrow();
