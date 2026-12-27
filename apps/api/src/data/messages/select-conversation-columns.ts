import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { storefrontConversation } from "../organizers/storefront-conversation.js";

type Database = Kysely<DB>;

export function selectConversationColumnsData(db: Database) {
  return db
    .selectFrom("conversations as c")
    .leftJoin("organizers as o", "o.id", "c.organizer_id")
    .leftJoin("users as customer", "customer.id", "c.customer_id")
    .leftJoin("booking_requests as br", (join) =>
      join
        .onRef("br.id", "=", "c.booking_request_id")
        .on("br.submitted_at", "is not", null),
    )
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom("event_days")
          .select(["event_date", "starts_at", "ends_at"])
          .whereRef("booking_request_id", "=", "br.id")
          .where("status", "in", ["requested", "scheduled"])
          .orderBy("event_date")
          .orderBy("created_at")
          .orderBy("id")
          .limit(1)
          .as("first_request"),
      (join) => join.onTrue(),
    )
    .select((eb) => [
      "c.id",
      "c.organizer_id",
      "o.name as organizer_name",
      "o.slug as organizer_slug",
      "c.customer_id",
      eb.ref("br.id").as("booking_request_id"),
      "c.created_at",
      "c.updated_at",
      eb.ref("customer.display_name").as("customer_display_name"),
      eb.ref("customer.email").as("customer_email"),
      storefrontConversation("c").as("is_storefront_inquiry"),
      eb.ref("br.event_type").as("event_type"),
      sql<string | null>`first_request.event_date::text`.as(
        "event_preferred_date",
      ),
      eb.ref("first_request.starts_at").as("event_starts_at"),
      eb.ref("first_request.ends_at").as("event_ends_at"),
    ]);
}
