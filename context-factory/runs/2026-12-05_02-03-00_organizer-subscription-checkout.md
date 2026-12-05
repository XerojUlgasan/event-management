# Organizer Starter checkout

Started: 2026-12-05T01:47:00+08:00
Updated: 2026-12-05T02:03:00+08:00
Status: in-progress
Scope: Organizer subscription migration, API, Xendit sandbox verification, and CI secret sync in the assigned worktree
Checkout: `t3/organizer-subscription-checkout`, based on `b38c9c19c4335be78ee077d6ab02a32138e55b29`
Continues: none

## Goal

Give an admin member a server-priced Starter checkout and subscription status for the selected organizer. Apply one Manila calendar month per verified capture.

## Result

The additive migration replayed on isolated PostgreSQL. Checkout reserves the payment reference before calling Xendit, reuses active sessions, and waits for an ambiguous create attempt to expire. The callback verifies captures against the configured credentials and commits the payment, expiry, and event processing in one transaction. The [product reference](../business/product.md#organizer-subscriptions) documents the routes and release settings.

## Verification

The focused suite exercises membership checks, checkout concurrency, pricing, expiry, renewal, merchant payment validation, and callback reordering on disposable migrated PostgreSQL. RLS checks verified the application owner can write and client roles lack table access.

Through the isolated Astro and Supabase Edge runtime, a saved organizer signed in by password and started a real Xendit sandbox checkout. QRPh **Simulate success** showed PHP 499.50 paid. The Xendit Payment API returned one successful automatic capture and the saved payment reference. A local authenticated replay constructed from those provider records activated Starter. Duplicate replays preserved expiry.

## Remaining work

Verify provider delivery to the configured callback after integration. The isolated runtime used local replay and left the callback configuration in place. Production deployment remains outside this run.

## Resume here

Apply the migration to the intended test database and serve the matching Edge bundle with the sandbox key and matching callback token. Sign in as a saved organizer admin, start checkout through the documented API, then open the returned link and complete the QRPh sandbox simulation. Check that Xendit delivery reaches the expected callback and the same organizer's status shows an active Starter plan.
