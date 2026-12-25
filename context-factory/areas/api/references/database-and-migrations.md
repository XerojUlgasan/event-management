# Database and migrations

## Ownership and workflow

`apps/api/prisma/schema.prisma` and `prisma/migrations/` own schema changes; runtime queries use Kysely in `src/data/`. `src/db/types.ts` is generated from the migrated database by `pnpm db:generate`; never hand-edit it. Prisma configuration resolves its connection through `src/db/config.ts`.

For a schema change, inspect existing migrations and constraints, update the Prisma schema where applicable, create and review the migration with `pnpm db:migrate`, regenerate types from the migrated database, update consumers, and run relevant checks. `pnpm db:deploy` applies committed migrations; it does not create one. SQL-only access changes need no Prisma or Kysely regeneration. Inspect the target and impact before any migration, seed, or test; keep connection values private.

New application tables must enable RLS and remove unused `PUBLIC`, `anon`, and `authenticated` grants. API access relies on the server role owning tables or having `BYPASSRLS`; Supabase roles may be absent on Compose. Existing migrations do not automatically protect future tables. Use `test:rls` and note when role-specific checks are skipped.

## Environment and destructive history

The local Supabase stack supplies the Edge function's `SUPABASE_DB_URL`. The Node API, default Prisma configuration, and seeds use the URL set in the API environment, which points to Compose PostgreSQL in the example. Check the current scripts and environment target before operating either stack. See [seed one table](../../../workflows/qa/references/seed-a-table.md) for insert-only behavior and fixture ownership. `pnpm db:reset` clears the target's application tables, replays the migrations and runs the same demo seed. It validates the loopback target and local seed configuration before invoking Prisma. Load the [local R2 settings](../../../workflows/qa/references/accounts.md) and keep the bucket running throughout the reset.

Inspect every pending migration on the actual target before deployment. Review destructive SQL, assumptions about existing data, and compatibility with the current and next API, worker, and web releases. Replay against disposable data that exercises the change. Preserve applied migrations and back up affected data when its history matters.

## Organizer ownership

Inspect the [Prisma schema](../../../../apps/api/prisma/schema.prisma), [migration SQL](../../../../apps/api/prisma/migrations/), and [membership queries](../../../../apps/api/src/data/auth/can-admin-access-organizer.ts) before changing tenant-owned data. Follow parent references for child records. Verify an allowed operation and a cross-organizer denial through the API.

Tenant-owned inserts must supply `organizer_id` or use the scoped connection setting `clemora.organizer_id`. The [legacy pool](../../../../apps/api/src/db/client.ts) configures the initial organizer ID. The [seed](../../../../apps/api/src/db/seed.ts) provisions its fixture row. Environments that skip demo seeding must provision that organizer before legacy organizer-owned writes.

Tests with their own PostgreSQL pools must create organizer fixtures first. Prefer explicit organizer IDs in direct SQL. For a test using connection defaults, use disposable-process `PGOPTIONS` with `-c clemora.organizer_id=<fixture UUID>` and verify that it matches the inserted fixture.

## Stored documents and media

Check both database constraints and the application readers/writers for JSONB changes. For package contents and add-ons, inspect the [runtime schemas](../../../../packages/contracts/src/catalog-service-terms.ts) and [media reference queries](../../../../apps/api/src/data/catalog-media/). Verify stored documents, concurrency checks on the owning row, and any required indexes or derived data after replay. Follow [catalog media](external-image-urls.md) before changing reference or cleanup logic.
