import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export async function hasCatalogListingReferenceData(
  db: Kysely<DB> | Transaction<DB>,
  listing: { kind: "package" | "service"; id: string },
) {
  const field = listing.kind === "package" ? "packageId" : "serviceId";
  const ref = sql<boolean>`canvas @> jsonb_build_array(jsonb_build_object('widgets', jsonb_build_array(jsonb_build_object(${sql.lit(field)}, ${listing.id}::text))))`;

  const [packageRef, serviceRef, bookingRef] = await Promise.all([
    db.selectFrom("packages").select("id").where(ref).executeTakeFirst(),
    db.selectFrom("services").select("id").where(ref).executeTakeFirst(),
    listing.kind === "service"
      ? db
          .selectFrom("event_services")
          .innerJoin(
            "booking_requests as b",
            "b.id",
            "event_services.booking_request_id",
          )
          .select("event_services.id")
          .where("service_id", "=", listing.id)
          .where((eb) =>
            eb.or([
              eb("offer", "is not", null),
              eb("event_day_id", "is not", null),
              eb("b.submitted_at", "is", null),
            ]),
          )
          .executeTakeFirst()
      : Promise.resolve(undefined),
  ]);

  return Boolean(packageRef || serviceRef || bookingRef);
}
