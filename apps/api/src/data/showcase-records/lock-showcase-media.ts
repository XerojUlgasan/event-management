import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";

/** Lock in ID order across saves, deletes, and shared media cleanup. */
export const lockShowcaseMediaData = (
  db: Transaction<DB>,
  ids: string[],
  recordId?: string,
  organizerId?: string,
) =>
  db
    .selectFrom("media_assets")
    .select(["id", "kind", "showcase_record_id"])
    // Other catalog uploads can contain private booking photos.
    .$if(organizerId !== undefined, (q) =>
      q.where("organizer_id", "=", organizerId!).where((eb) =>
        eb.or([
          eb("storage_key", "like", "showcase-media/%"),
          // Preserve pre-existing sample covers and gallery items on edits.
          ...(recordId
            ? [
                eb("showcase_record_id", "=", recordId),
                eb(
                  "id",
                  "in",
                  eb
                    .selectFrom("showcase_records")
                    .select("cover_media_id")
                    .where("id", "=", recordId),
                ),
              ]
            : []),
        ]),
      ),
    )
    .where((eb) =>
      eb.or([
        ...(ids.length ? [eb("id", "in", ids)] : []),
        ...(recordId ? [eb("showcase_record_id", "=", recordId)] : []),
      ]),
    )
    .orderBy("id")
    .forUpdate()
    .execute();
