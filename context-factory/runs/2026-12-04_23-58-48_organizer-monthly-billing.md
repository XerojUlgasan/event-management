# Monthly organizer subscription

Started: 2026-12-04T23:58:48+08:00
Updated: 2026-12-05T00:25:48+08:00
Status: blocked
Scope: Implement the organizer billing sample and verify its monthly lifecycle. PayMongo merchant verification is blocked.
Checkout: Main worktree at `667063c6`, with the organizer membership spec, roadmap, and product edits already present.
Continues: [SALIKHA rollout integration](2026-12-04_00-25-32_salikha-rollout-integration.md)

## Result

Existing organizer workspaces have a Billing screen for a single ₱499.50 monthly sample. A saved organizer administrator can start or resume Maya authorization, view verified periods and invoices, and request cancellation. The [membership spec](../business/organizer-membership-spec.md) describes setup. Tier benefits, live pricing, quotas, and access restrictions are later decisions.

## Verification

Applied `20261204160434_organizer_billing` to the local Supabase database used by the running Edge API. Verified migration history, row-level security, and that the anonymous and authenticated database roles lack direct access to all three billing tables. The main workspace displayed the monthly sample in Chromium after login and reload. The API denied a second organizer access and returned a configuration error on checkout without a provider plan.

A separate loopback Supabase Edge runtime served the worktree's bundle with disposable PostgreSQL and a local HTTP PayMongo fixture. Chromium exercised signup, pending return, duplicate submission, signed invoice processing, a failed month-end renewal followed by a successful retry, duplicate and late delivery, a missed webhook recovered on refresh, and cancellation. Three invoice rows survived cancellation and reload. The fixture supplied the provider responses and signatures.

`pnpm build` passed. The API's `test:organizer-billing` (8 tests), `test:edge` (13), and `test:rls` (3) passed. Desktop and mobile Billing checks passed on the main local app. Changed source files passed ESLint. Workspace lint reported 17 existing blank-line errors in 11 untouched files.

Checkout also validates that the monthly plan can renew indefinitely. A regression case supplied a provider plan limited to two cycles and verified rejection before either a remote customer or a local subscription was created. Billing tests, API type checking, the Edge bundle, and the running Edge checks passed after this change.

## Resume here

The merchant's test API returned HTTP 403 `merchant_invalid_state` for both listing and creating the scheduled sample plan. The test account had zero registered webhooks. After PayMongo enables scheduled Maya subscriptions, create the plan, configure its ID and the test webhook, then repeat the lifecycle with actual provider deliveries and a renewal triggered in test mode. [PayMongo account activation](https://docs.paymongo.com/docs/account-settings-account-capabilities#subscriptions)
