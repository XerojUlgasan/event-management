# Starter checkout and workspace switching

Started: 2026-12-05T09:54:00+08:00
Updated: 2026-12-05T10:12:06+08:00
Status: complete locally
Scope: New organizer checkout, private setup, billing, and local mode preference
Checkout: `/home/zxero/Documents/projects/event_management_v2`, `main`, backend integration `b88da2d1`
Continues: [Organizer Starter integration](2026-12-05_02-17-45_organizer-subscription-integration.md)

## Result

The public Starter plan displays PHP 499.50 and opens the existing sign-in and registration dialog when needed. The customer workspace opens checkout automatically. A verified Xendit payment grants the same account an admin membership for one private organizer. Setup asks for the business name. The Customer / Organizer switch stores the account’s preference in the browser, and organizer billing shows the paid-through date with manual renewal.

The checkout review takes its amount-due placement from the [Pipedrive purchase flow](https://mobbin.com/flows/5d1c7bc1-98be-4ec9-988c-67422502e76b?tab=screens). SALIKHA uses its shared dialog and sends payment details directly to hosted Xendit checkout.

## Verification

Applied `20261205010000_organizer_onboarding` and `20261205010100_realtime_dual_account_access` to the isolated Supabase database on loopback port 57222. Served the current checkout’s Astro build and Supabase Edge bundle on the isolated stack. Chromium exercised registration, existing-account sign-in, direct entry for a signed-in customer, Xendit QRPh test capture, automatic return to setup on the same origin, saving the business name, and workspace switching on a narrow viewport. The database recorded two verified payments and two private workspaces with one admin membership each. Neither payment required a callback replay.

The backend chief ran 48 focused checks and 14 checks against the assigned Edge runtime. The integrated checkout passed 18 targeted API tests and 27 web routing and storefront tests, API and Astro type checks, the Astro build, and the guidance and design checks. Chromium also showed both existing personal inquiries after the fixture account gained organizer access, and described a direct draft storefront URL as unavailable. Workspace-wide lint stopped at 14 errors in unchanged files.

## Resume here

See [organizer subscriptions](../business/product.md#organizer-subscriptions) for the runtime contract. To repeat the browser check, use an isolated migrated stack, an HTTPS `WEB_ORIGIN` that matches the browser’s origin, and an Xendit test key. Open `/pricing`, select Starter, and use the QRPh sandbox simulator. Confirm the private setup screen appears, then switch modes and reopen `/app`. Provider-initiated callback delivery was not observed on the integrated stack. Reconcile that evidence separately during rollout.
