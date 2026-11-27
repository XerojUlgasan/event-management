import { AsyncLocalStorage } from "node:async_hooks";
import { Kysely, PostgresDialect } from "kysely";
import { Client, Pool, type PoolClient, type PoolConfig } from "pg";
import type { DB } from "./types.js";

// undefined is the global connection, null is the isolated legacy workspace.
const organizerScope = new AsyncLocalStorage<string | null | undefined>();

const configuredDatabases = new WeakSet<Kysely<DB>>();

export function createOrganizerDatabase(options: PoolConfig) {
  const url = options.connectionString && new URL(options.connectionString);

  if (
    Number(options.port) === 6543 ||
    (url &&
      (url.port === "6543" ||
        url.searchParams.get("pgbouncer") === "true" ||
        url.searchParams.get("pool_mode") === "transaction"))
  )
    throw new Error(
      "Organizer operations require a direct or session-pooled PostgreSQL connection",
    );

  const pool = new Pool(options);
  const connectionScopes = new WeakMap<PoolClient, string | null | undefined>();

  pool.on("error", () => {
    console.error("An idle database connection was lost.");
  });

  const database = new Kysely<DB>({
    dialect: new PostgresDialect({
      controlClient: Client,
      pool: {
        options,
        end: () => pool.end(),
        async connect() {
          const organizerId = organizerScope.getStore();
          const connection = await pool.connect();

          try {
            // Every checkout is scoped before Kysely can execute a query or begin a transaction.
            // The database URL must use a direct or session-pooled connection.
            if (organizerId !== connectionScopes.get(connection)) {
              await connection.query(
                "select set_config('gather.organizer_id', $1, false)",
                [organizerId ?? ""],
              );
              await connection.query(
                organizerId === undefined
                  ? "reset role"
                  : "set role gather_tenant_runtime",
              );
              connectionScopes.set(connection, organizerId);
            }

            return connection;
          } catch (error) {
            // A partial scope change must never make it back into the pool.
            connection.release(true);
            throw error;
          }
        },
      },
    }),
  });

  configuredDatabases.add(database);

  return database;
}

export function withOrganizerDatabase<T>(
  database: Kysely<DB>,
  organizerId: string | null,
  action: (scoped: Kysely<DB>) => Promise<T>,
): Promise<T> {
  if (organizerId !== null && !configuredDatabases.has(database)) {
    throw new Error("Organizer scope requires the organizer database adapter");
  }

  return organizerScope.run(organizerId, action, database);
}

export function withGlobalDatabase<T>(action: () => Promise<T>): Promise<T> {
  return organizerScope.run(undefined, action);
}
