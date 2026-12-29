# Seed one table

`pnpm db:seed` runs the [fixture writer](../../../../apps/api/src/db/seed/rollout.ts) in one transaction. [Fixture accounts](accounts.md) explains local password and R2 setup.

## What a fresh seed creates

The three organizers each receive two inquiries from each of the ten customers. The 60 conversations cover all seven event types and 84 event days. Follow an inquiry from its catalog selections through a consultation, revised quotation, deposit, confirmation and event checklist. Other examples stop at review, a request for details, a decline or a cancellation.

Dates follow the previous, current and next calendar months in Asia/Manila. A February run spans January through March. To reproduce a boundary, set `SEED_CLOCK` to a UTC timestamp such as `2028-01-31T16:00:00Z` for midnight on February 1 in Manila.

Every `pnpm db:seed` run recalculates the calendar on the same local database. For example, a March rerun moves the February examples into February through April. Existing demo bookings keep their IDs and prices. Their dates move together with their quotation snapshots, receipts, reminders, messages and preparation schedules. Rows created outside the seed keep their dates. If a requested date conflicts with a day you added, the transaction rolls back.

The [calendar refresh](../../../../apps/api/src/db/seed/refresh-dates.ts) runs the same fixture writers against temporary tables without uploading media or hashing passwords again. It copies an explicit list of date fields and related values back to matching fixture IDs. Use the local table owner that ran the migrations. The seed briefly blocks writes to the affected tables and pauses only the named history triggers inside its transaction. It restores them before commit, and rollback undoes both the trigger changes and the writes. Foreign keys and other triggers stay active. No superuser grant or database reset is needed. When adding a dated fixture, register its key and fields in the refresh list and test a month change.

The [seed test](../../../../apps/api/tests/seed.test.ts) lists fresh counts for all 43 tables. Payment examples have no live checkout links. The seed leaves sessions, jobs, outgoing emails and provider webhooks empty.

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
