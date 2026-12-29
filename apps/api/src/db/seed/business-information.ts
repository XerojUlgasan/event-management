import type { BusinessInformation } from "@event-management/contracts/business-information";
import { sql } from "kysely";
import type { Json } from "../types.js";
import type { SeedDb } from "./context.js";

export async function seedBusinessInformation(
  db: SeedDb,
  organizerId: string,
  profile: BusinessInformation,
  createdAt: Date,
) {
  await db
    .insertInto("business_information")
    .values({
      id: 1,
      organizer_id: organizerId,
      information: profile,
      updated_at: createdAt,
    })
    .onConflict((conflict) =>
      conflict
        .columns(["organizer_id", "id"])
        .doUpdateSet((eb) => ({
          information: eb.ref("excluded.information"),
          updated_at: sql<Date>`greatest(clock_timestamp(), business_information.updated_at + interval '1 millisecond')`,
        }))
        // Only the migration placeholder is eligible. Admin saves persist a full document.
        .where("business_information.information", "=", sql<Json>`'{}'::jsonb`),
    )
    .execute();
}
