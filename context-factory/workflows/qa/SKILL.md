---
name: qa
description: Verify Clemora browser flows with Playwright, authenticate API checks, inspect PostgreSQL read-only, extend one-table seeds, or benchmark a measured claim.
---

# QA

Follow the [mandatory impact analysis](../../README.md#mandatory-impact-analysis) before selecting cases. Match each mapped workflow to evidence or a blocker. Immediately report newly discovered impacts to the user, including failures outside the edited path.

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
3. Check `pnpm room status <name>` for a ready [test room](references/accounts.md#test-rooms). Set `PLAYWRIGHT_TEST_BASE_URL` to its web URL and navigate with relative paths. For authenticated flows, sign in through the web UI with a [fixture account](references/accounts.md) and confirm the role and membership via `/v1/me` in the same session. Keep each user in a separate browser context.
4. Use headless Chromium with one worker by default. If needed, install it with `pnpm --dir apps/web exec playwright install --only-shell chromium`. Run `pnpm --dir apps/web run test:e2e tests/<domain>/<flow>-e2e.test.ts` from the repository root with the actual file path. Omit the path for the full suite before a major release.
5. Check form errors, recovery, API responses, and database effects where applicable. For real-time flows use a target with Realtime enabled. Verify the subscription event and UI update without reloading, and check excluded users. The default room disables Realtime.

## DOM tests

**Required for every new or changed test that uses happy-dom.** A failed check that receives a page element can use gigabytes of memory in seconds, because Node prints the element and everything it links to, including the whole simulated browser.

1. Never pass an element, or an object or array containing one, to `assert.equal`, `assert.deepEqual` or their `not` and `strict` variants. Compare a boolean, text or attribute instead.

   | Check | Write | Avoid |
   | --- | --- | --- |
   | Element is absent | `assert.ok(!container.querySelector("dialog"))` | `assert.equal(container.querySelector("dialog"), null)` |
   | Same element or focus | `assert.ok(document.activeElement === opener)` | `assert.equal(document.activeElement, opener)` |
   | List of elements | Compare `length`, then each item with `===` | `assert.deepEqual([...buttons], [opener])` |
   | Content | `assert.equal(title.textContent, "Saved")` | |

   Apply this to variables and helpers that return elements, such as `button("Save")`.
2. Give a new or changed DOM test script in `package.json` the same protection as `test:booking`: a `timeout` for the whole run, `--test-concurrency=1` and `--test-timeout=30000`.
3. While editing, run only the affected test file. Run the full related script once before pushing.
4. Treat a test run that hangs or runs out of memory as a failure. Check for this pattern before rerunning it or raising a limit.

## Local test suites

- Run `pnpm --dir apps/web run test:booking` for the booking DOM tests on Linux. The command limits each test to 30 seconds and the whole run to 90 seconds.
- `test:catalog` and `test:proposal-status` run one file at a time. Each test is limited to 30 seconds and the whole run to 5 minutes. While editing, run only the affected file, then the full script once at the end.
- Use [disposable PostgreSQL](references/local-workspaces.md#database-tests) for database suites. Keep database resets away from the seeded room. `test:auth` starts the Firebase Auth emulator.
- For `test:edge`, set `EDGE_API_URL` to the direct function URL from the [Edge-enabled room](references/accounts.md#test-rooms).
- Close test pools before dropping a private database. Use ordinary `DROP DATABASE` so PostgreSQL can wait for disconnects. `WITH (FORCE)` can interrupt idle clients that are still closing after `pool.end()` resolves.
- Each private test database starts without the room's demo data. After migrations, seed the rows the suite needs. For [organizer-owned writes](../../areas/api/references/database-and-migrations.md#organizer-ownership), reuse the [organizer fixture and pool settings](../../../apps/api/tests/helpers/test-organizer.ts). Grant [admin membership](../../../apps/api/tests/helpers/legacy-admin-fixture.ts) only to the intended test admins.

## Collect useful evidence

1. State the claim, expected result, relevant role/input, and check that could disprove it. For behavior changes, cover meaningful invalid, failed, stale/concurrent, and success cases from the affected contract.
2. Inspect test setup and side effects. Prefer existing focused tests and disposable fixtures; review-only work does not authorize shared-data writes, resets, migrations, or restarts. Do not alter another user's records.
3. Inspect actual output and, when persistence is claimed, read back the saved result. Direct SQL checks DB access; it does not impersonate an application role. Browser permission controls require authenticated API proof too.
4. Report the result, revision, environment, evidence, and gaps. Clean up only task-created fixtures/sessions and record any remaining side effects.

Source, types, tests, API responses, DB rows, browser journeys, emulators, and real providers establish different boundaries. Simulated responses/fake storage do not prove live providers. If setup is unavailable, report the gap rather than turning it into a pass.
