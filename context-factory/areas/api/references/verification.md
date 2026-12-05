# API verification

Choose the closest suite in [apps/api/package.json](../../../../apps/api/package.json). Inspect setup and teardown before running it. Many integration suites create and drop disposable migrated PostgreSQL databases. Confirm the target and prerequisites first.

- Database-backed suites can use `pnpm db:test test:SUITE` against an isolated, on-demand PostgreSQL test instance. See [local workspace resources](../../../workflows/qa/references/local-workspaces.md#database-tests).
- Auth and sessions: `test:auth` uses the Firebase Auth emulator. Run `test:password` for persisted hash compatibility and `test:guest-chat` for guest ownership, expiry, concurrency, claim, or revocation. Pair auth changes with affected browser flows.
- Edge routing or runtime imports: serve the current local bundle and run `test:edge`. Confirm which routes, requests, and runtime the suite exercised.
- Schema and permissions: replay affected migrations on a disposable database. Run `test:rls` for access changes and report any skipped checks when Supabase roles are absent.
- Types and schema: `pnpm --filter @event-management/api check` and `pnpm db:validate` where applicable.

Check actual responses, authorization, persisted effects, rollback, and recovery where relevant. Report the checked runtime and distinguish synthetic storage or models from hosted provider evidence. Use the [QA workflow](../../../workflows/qa/SKILL.md) for local sessions and read-back.
