# Customer inquiry and conversation details

Started: 2026-12-03T22:43:47+08:00
Updated: 2026-12-03T23:04:00+08:00
Status: complete
Scope: Implement the public inquiry journey and the customer and organizer Messages details panel in an isolated checkout.
Checkout: `codex/customer-inquiry-flow` at committed `main` base `cadc2165`, with milestone edits in its working tree.
Continues: [SALIKHA frontend standardization](2026-12-03_16-44-52_salikha-frontend-standardization.md)

## Result

Public directory, storefronts, and listing views read the organizer catalog API. The inquiry form supports a listing or custom event, editable review, same-tab sign-in continuation, and a receipt that opens the exact My Events record or conversation. The admin workspace links to the saved-membership organizer inbox. Linked conversations start with details closed. The info button opens a desktop sidebar or a narrower-screen drawer.

## Verification

The isolated runtime uses a production web build on loopback port 56531, a Node API on 56530, and a dedicated Supabase PostgreSQL database on 56522. The database has the 99 existing migrations and synthetic data for two businesses and four role accounts. The feature adds no schema migrations.

Browser checks exercised listing inquiry review and post-sign-in edits, a two-date custom inquiry, both receipt destinations, the panel on desktop and phone widths for both roles, and saved replies across sessions. A cross-organizer inbox URL was rejected. Focused web and API tests exercised review continuation, repeat submission, access controls, and the legacy routes.

## Resume here

Open the [local directory](http://127.0.0.1:56531/organizers) or [organizer inbox](http://127.0.0.1:56531/app/organizers/inbox). The worktree-local runtime scripts and synthetic seed are in `.scratch/customer-inquiry-runtime/`. Leave the original checkout and its runtime separate. Storefront inquiries use text messages and manual handling.
