# Seed one table

`pnpm db:seed` runs the [fixture writer](../../../../apps/api/src/db/seed/rollout.ts) in one transaction. [Fixture accounts](accounts.md) explains local password and R2 setup.

## Dates and reruns

Find expected records and counts in the [seed test](../../../../apps/api/tests/seed.test.ts). Payment fixtures have no live checkout links. Fixture dates cover the previous, current, and next months in Asia/Manila. Set `SEED_CLOCK` to a UTC timestamp for a repeatable run. For example, `2028-01-31T16:00:00Z` is midnight on February 1 in Manila.

Reruns move existing fixture dates together and preserve IDs, prices, and non-fixture records. A date conflict rolls back the transaction. Use the local table owner that ran the migrations. The [calendar refresh](../../../../apps/api/src/db/seed/refresh-dates.ts) briefly blocks writes and pauses named history triggers within the transaction. For new dated fixtures, register their keys and fields in the refresh list and check a month change.

## Choose the fixture module

Trace the insert order in the fixture writer. Start with [catalog fixtures](../../../../apps/api/src/db/seed/rollout-catalog.ts) or [inquiry fixtures](../../../../apps/api/src/db/seed/rollout-inquiries.ts) when adding rows that use those saved parents.

Extend the module that owns the table. Pass the saved parent records and required organizer ID into the new insert. Check the Prisma model, current migration constraints and the application service that writes the same row. Account roles, event and inquiry statuses, quotation amounts and catalog/media ownership must agree with the service rules.

## Preserve saved edits

Derive each fixture ID with `scenarioId` and a stable key. Preserve the existing keys and organizer IDs when editing fixture definitions. Use `insertIfNew` for tables with an `id`, and honor any additional natural key such as an organizer-scoped slug. Read back existing parents before deriving child values. Use `seedClock()` for relative dates and give related inquiries and schedules consistent timestamps.

Pass the organizer explicitly for owned media and listings. Use `seedAssetUpload` for checked-in sample photos. The storage helper can reuse identical objects left by an aborted database transaction. Confirm the rerun preserves existing records and sessions.

## Verify the addition

Extend `apps/api/tests/seed.test.ts` with the expected row count, a query that would reveal a broken parent or state, and a check that the rerun preserves an edited or unrelated row. Apply migrations to a disposable database, seed with local R2 and verify the stored records after two runs. The integration suite creates disposable local PostgreSQL databases and uses a storage test double.

```sh
pnpm --filter @event-management/api exec tsx --test tests/seed.test.ts
```

Update the [fixture manifest](../../../../scripts/salikha-fixtures.json) when the change adds a login. `pnpm db:seed-admin` is the separate Firebase administrator provisioning command.
