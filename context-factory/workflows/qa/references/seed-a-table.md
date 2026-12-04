# Seed one table

`pnpm db:seed` creates the SALIKHA demo with three organizers and 14 accounts. It runs the [fixture writer](../../../../apps/api/src/db/seed/rollout.ts) in one transaction. [Fixture accounts](accounts.md) explains local password and R2 setup.

## Choose the fixture module

The writer creates accounts, organizers and memberships before the catalogs, business profiles and agent settings. [Catalog fixtures](../../../../apps/api/src/db/seed/rollout-catalog.ts) add each organizer's packages, services, venue and showcase. [Inquiry fixtures](../../../../apps/api/src/db/seed/rollout-inquiries.ts) use those saved parents to create inquiries, status history, conversations, messages, quotations, notifications and scheduled days.

Extend the module that owns the table. Pass the saved parent records and required organizer ID into the new insert. Check the Prisma model, current migration constraints and the application service that writes the same row. Account roles, event and inquiry statuses, quotation amounts and catalog/media ownership must agree with the service rules.

## Preserve saved edits

Derive each fixture ID with `scenarioId` and a stable key. Preserve the existing keys and organizer IDs when editing fixture definitions. Use `insertIfNew` for tables with an `id`, and honor any additional natural key such as an organizer-scoped slug. Read back existing parents before deriving child values. Use `seedClock()` for relative dates and give related inquiries and schedules consistent timestamps.

Pass the organizer explicitly for owned media and listings. Use `seedAssetUpload` for checked-in sample photos. The storage helper can reuse identical objects left by an aborted database transaction. Reruns preserve existing records and sessions. The account writer upgrades original legacy fixture addresses and their password hashes in place. Subsequent runs preserve the saved accounts.

## Verify the addition

Extend `apps/api/tests/seed.test.ts` with the expected row count, a query that would reveal a broken parent or state, and a check that the rerun preserves an edited or unrelated row. Apply migrations to a disposable database, seed with local R2 and verify the stored records after two runs. The integration suite creates disposable local PostgreSQL databases and uses a storage test double.

```sh
pnpm --filter @event-management/api exec tsx --test tests/seed.test.ts
```

Update [fixture accounts](accounts.md) when the change adds a login. `pnpm db:seed-admin` is the separate Firebase administrator provisioning command.
