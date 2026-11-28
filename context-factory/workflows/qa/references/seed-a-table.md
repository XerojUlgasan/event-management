# Seed one table

Review the [current seed coverage](../../../../docs/SEED.md) and select a fixture that exercises the requested behavior. `apps/api/src/db/seed.ts` opens one transaction and calls `seedOrganizers` in `apps/api/src/db/seed/organizers.ts`.

1. Read the current schema, migration constraints, and service that normally creates the row. Use the same scope, relationships, allowed state, and calculations.
2. Insert the row after its parent fixtures. Use the matching organizer ID for rows owned by a workspace. Use `scenarioId()` with a stable key scoped to the organizer, and handle natural-key conflicts without taking ownership of existing records.
3. Run the root seed twice against a freshly migrated disposable database. Check that the expected organizers receive the rows, existing edits survive, and the seed leaves unscoped records unchanged.

```sh
pnpm --filter @event-management/api exec tsx --test tests/seed.test.ts
```

Update the [seed guide](../../../../docs/SEED.md) and [local fixture accounts](accounts.md) when the command’s coverage changes.
