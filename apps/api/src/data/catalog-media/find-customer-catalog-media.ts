import { sql } from "kysely";
import { catalogOwnerContainsMedia } from "./canvas-reference.js";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export const findCustomerCatalogMediaData = (
  db: Database,
  id: string,
  customerId: string,
) =>
  db
    .selectFrom("media_assets as m")
    .selectAll("m")
    .where("m.id", "=", id)
    .where("m.source", "=", "upload")
    .where(
      sql<boolean>`EXISTS (
 SELECT 1 FROM packages p JOIN booking_requests br ON br.id=p.custom_for_booking_request_id AND br.submitted_at IS NOT NULL
 WHERE ${catalogOwnerContainsMedia("p", sql.ref("m.id"))}
 AND p.package_type='custom' AND p.organizer_id=br.organizer_id
 AND br.customer_id=${customerId}::uuid
 AND EXISTS (
   SELECT 1 FROM event_days d
   JOIN event_days_package selected ON selected.event_day_id=d.id
   WHERE d.booking_request_id=br.id AND selected.package_id=p.id
 )
)`,
    )
    .executeTakeFirst();
