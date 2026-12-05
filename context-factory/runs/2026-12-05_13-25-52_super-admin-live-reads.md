# Super Admin saved organizer and subscription reads

Started: 2026-12-05T13:14:23+08:00
Updated: 2026-12-05T13:25:52+08:00
Status: complete
Scope: Connect supported Super Admin features to saved data and identify unavailable operations.
Checkout: Local main in the project root. API commit `e18a00a0` was integrated from the chief’s tested worktree. The frontend and guidance edits are in the working tree.
Continues: [Organizer subscriptions and renewals](2026-12-05_02-17-45_organizer-subscription-integration.md) and the [rollout integration](2026-12-04_00-25-32_salikha-rollout-integration.md).

## Result

The dashboard counts registered organizers, published storefronts, and active, expiring, and expired plans. Organizer lists and details read saved profiles and publication state. Subscriptions reads saved plans and expiry in Philippine time. Cases, the platform audit log, verification and publication actions, access restrictions, and manual plan changes remain unavailable. The public directory retains its published-only filter and existing response shape. [Current product scope](../business/product.md#current-implementation)

## Verification

The isolated local PostgreSQL database applied all 111 existing migrations. The integrated Node API and Astro build passed direct HTTP checks across all five platform pages and both platform APIs for Super Admin, organizer admin, customer, and guests. The browser covered empty and populated screens, search, storefront and expiry filters, direct organizer details, link navigation, reload after a saved profile change, mobile table scrolling, and sign-out.

Twenty-six API and twenty-nine web tests passed. API and web types, the web and Edge builds, scoped lint and formatting, and design and structure checks passed. The workspace-wide check stopped on 14 lint errors in untouched files. No new migration or hosted deployment was needed for local verification.

## Resume here

Open the [local Super Admin panel](http://localhost:46152/app/platform) with the Super Admin entry in the [fixture account guide](../workflows/qa/references/accounts.md#salikha-rollout). The web build, Node API, and dedicated PostgreSQL instance were left running with isolated fixtures. Hosted verification remains open.
