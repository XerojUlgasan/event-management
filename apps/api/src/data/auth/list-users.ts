import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";

function directoryCustomers(db: Kysely<DB>, organizerId?: string) {
  const users = db
    .selectFrom("users")
    .select(["users.id", "users.display_name", "users.email"]);

  if (organizerId)
    return users
      .innerJoin(
        "organizer_memberships",
        "organizer_memberships.user_id",
        "users.id",
      )
      .where("organizer_memberships.organizer_id", "=", organizerId)
      .where("organizer_memberships.role", "=", "customer")
      .select("organizer_memberships.joined_at as created_at");

  return users
    .select("users.created_at")
    .where("users.role", "=", "customer")
    .where((eb) =>
      eb.or([
        eb.not(
          eb.exists(
            eb
              .selectFrom("organizer_memberships")
              .select("user_id")
              .whereRef("user_id", "=", "users.id"),
          ),
        ),
        eb.exists(
          eb
            .selectFrom("conversations")
            .select("customer_id")
            .whereRef("customer_id", "=", "users.id")
            .where("organizer_id", "is", null),
        ),
        eb.exists(
          eb
            .selectFrom("booking_requests")
            .select("customer_id")
            .whereRef("customer_id", "=", "users.id")
            .where("organizer_id", "is", null),
        ),
      ]),
    );
}

export function listUsersData(
  db: Kysely<DB>,
  input: {
    search: string;
    position?: { name: string; id: string };
    limit: number;
    organizerId?: string;
  },
) {
  let query = db
    .selectFrom(directoryCustomers(db, input.organizerId).as("customer"))
    .selectAll("customer")
    .select(sql<string>`coalesce(display_name, '')`.as("cursor_name"));

  if (input.search)
    query = query.where(
      sql<boolean>`strpos(lower(concat_ws(' ', display_name, email)), ${input.search}) > 0`,
    );

  if (input.position)
    query = query.where(
      sql<boolean>`(coalesce(display_name, ''), id) > (${input.position.name}, ${input.position.id}::uuid)`,
    );

  return query
    .orderBy(sql`coalesce(display_name, '')`, "asc")
    .orderBy("id", "asc")
    .limit(input.limit + 1)
    .execute();
}

export async function userDirectoryStats(db: Kysely<DB>, organizerId?: string) {
  const row = await db
    .selectFrom(directoryCustomers(db, organizerId).as("customer"))
    .select([
      sql<number>`count(*)::int`.as("customer_total"),
      sql<number>`count(*) filter (where date_trunc('month', created_at at time zone 'Asia/Manila') = date_trunc('month', now() at time zone 'Asia/Manila'))::int`.as(
        "customer_joined",
      ),
    ])
    .executeTakeFirstOrThrow();

  return {
    customerTotal: row.customer_total,
    customerJoined: row.customer_joined,
  };
}
