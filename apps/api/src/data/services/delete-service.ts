import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export async function deleteServiceData(db: Transaction<DB>, id: string) {
  // A submitted request without an active offer retains its customer snapshot.
  // Drafts and active offers still need the listing and block deletion.
  await db
    .updateTable("event_services")
    .set({ service_id: null, updated_at: new Date() })
    .where("service_id", "=", id)
    .where("offer", "is", null)
    .where("event_day_id", "is", null)
    .where(
      "booking_request_id",
      "in",
      db
        .selectFrom("booking_requests")
        .select("id")
        .where("submitted_at", "is not", null),
    )
    .execute();

  return db.deleteFrom("services").where("id", "=", id).execute();
}
