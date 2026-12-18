import { managedBookingScope } from "../organizers/admin-organizer-access.js";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export async function listBookingRequestDailyCountsData(
  db: Database,
  adminUserId: string,
  month: string,
  status?: string,
) {
  const result = await sql<{ day: string; count: string }>`
    SELECT d.event_date::text AS day, count(DISTINCT br.id)::text AS count
    FROM booking_requests br
    JOIN event_days d ON d.booking_request_id = br.id AND d.status IN ('requested', 'scheduled')
    WHERE ${managedBookingScope(adminUserId, "br")} AND br.submitted_at IS NOT NULL
      AND d.event_date >= ${month + "-01"}::date AND d.event_date < ${month + "-01"}::date + interval '1 month'
      ${status ? sql`AND br.status = ${status}` : sql``}
    GROUP BY d.event_date ORDER BY d.event_date
  `.execute(db);

  return result.rows;
}
