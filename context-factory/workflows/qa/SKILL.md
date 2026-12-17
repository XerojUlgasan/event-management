---
name: qa
description: Verify Clemora browser flows with Playwright, check CI readiness, authenticate API checks, inspect PostgreSQL read-only, extend one-table seeds, or benchmark a measured claim.
---

# QA

Use for behavior checks and evidence. Confirm the actual checkout, process, API/database target, roles, and available setup before execution. Read [API verification](../../areas/api/references/verification.md) for integration suites and [frontend verification](../../areas/frontend/references/styling-and-verification.md) for browser/UI claims.

## Choose the procedure

| Need | Read |
| --- | --- |
| Choose a local login | [Fixture accounts](references/accounts.md) |
| Choose a worktree, test database, or local stack | [Local workspace resources](references/local-workspaces.md) |
| Obtain and clean up API sessions | [Session procedure](references/sessions.md) |
| Discover schema or run custom read-only SQL | [PostgreSQL queries](references/pg-query.md) |
| Add seeded rows for one table | [Seed one table](references/seed-a-table.md) |
| Compare performance or report measurements | [Benchmark](references/benchmark.md) |

## Playwright browser tests

**Required for all agents.** Use Playwright for functional browser interactions and assertions. Use Computer Use or Browser Use for visual inspection, exploration, screenshots, and recordings.

1. Check [existing web tests](../../../apps/web/tests/) and [package scripts](../../../apps/web/package.json) first. Keep Node, DOM, and API checks running independently. Reuse matching coverage. Setup or guidance work alone never authorizes generating test cases.
2. When authorized to save a journey, import `test` and `expect` from `@playwright/test` in `apps/web/tests/<domain>/<flow>-e2e.test.ts`. Follow the [web test structure](../../areas/frontend/references/project-structure.md). The [Playwright configuration](../../../apps/web/playwright.config.ts) discovers these files automatically. Keep one-off probes temporary.
3. Check `pnpm room status <name>` for a ready [test room](references/accounts.md#test-rooms). Set `PLAYWRIGHT_TEST_BASE_URL` to its web URL and navigate with relative paths. CI sets this for you. For authenticated flows, sign in through the web UI with a [fixture account](references/accounts.md) and confirm the role and membership via `/v1/me` in the same session. Keep each user in a separate browser context.
4. Use headless Chromium with one worker by default. If needed, install it with `pnpm --dir apps/web exec playwright install --only-shell chromium`. Run `pnpm --dir apps/web run test:e2e tests/<domain>/<flow>-e2e.test.ts` from the repository root with the actual file path. Omit the path for the full suite before a major release.
5. Check form errors, recovery, API responses, and database effects where applicable. For real-time flows use a target with Realtime enabled. Verify the subscription event and UI update without reloading, and check excluded users. The default room disables Realtime.

## CI readiness

The [CI workflow](../../../.github/workflows/ci-readiness.yml) starts local R2 and an [Edge-enabled test room](references/accounts.md#test-rooms). It applies migrations, seeds the database, and checks login, membership, catalog, and media through both Astro's Edge proxy and the Node API before running suites. It never deploys.

- The [suite runner](../../../scripts/run-ci-tests.mjs) runs `test:edge` against the live local function, then the root and web tests. In parallel, the remaining API suites run sequentially through [disposable PostgreSQL](references/local-workspaces.md#database-tests). `test:auth` starts the Firebase Auth emulator. Keep database resets away from the seeded room.
- Close test pools before dropping a private database. Use ordinary `DROP DATABASE` so PostgreSQL can wait for disconnects. `WITH (FORCE)` can interrupt idle clients that are still closing after `pool.end()` resolves.
- Each private test database starts without the room's demo data. After migrations, seed the rows the suite needs. For [organizer-owned writes](../../areas/api/references/database-and-migrations.md#organizer-ownership), reuse the [organizer fixture and pool settings](../../../apps/api/tests/helpers/test-organizer.ts). Grant [admin membership](../../../apps/api/tests/helpers/legacy-admin-fixture.ts) only to the intended test admins.
- A separate step runs `test:e2e` against the same website. Without matching files CI reports a skip. A skipped suite provides no browser evidence. Keep cleanup unconditional and report any failed suites.
- `CI_WEB_URL` and `PLAYWRIGHT_TEST_BASE_URL` identify the website. `CI_API_URL` points to its same-origin `/v1` endpoint. Direct checks use `EDGE_API_URL` (ends in `/functions/v1/api`) or `CI_NODE_API_URL` (ends in `/v1`).

## Collect useful evidence

1. State the claim, expected result, relevant role/input, and check that could disprove it. For behavior changes, cover meaningful invalid, failed, stale/concurrent, and success cases from the affected contract.
2. Inspect test setup and side effects. Prefer existing focused tests and disposable fixtures; review-only work does not authorize shared-data writes, resets, migrations, or restarts. Do not alter another user's records.
3. Inspect actual output and, when persistence is claimed, read back the saved result. Direct SQL checks DB access; it does not impersonate an application role. Browser permission controls require authenticated API proof too.
4. Report the result, revision, environment, evidence, and gaps. Clean up only task-created fixtures/sessions and record any remaining side effects.

Source, types, tests, API responses, DB rows, browser journeys, emulators, and real providers establish different boundaries. Simulated responses/fake storage do not prove live providers. If setup is unavailable, report the gap rather than turning it into a pass.
