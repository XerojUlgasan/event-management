# SALIKHA frontend standardization

Started: 2026-12-03T16:44:52+08:00
Updated: 2026-12-03T17:10:44+08:00
Status: complete
Scope: Implement the authorized routing, workspace, session, and catalog audit fixes in the current checkout.
Checkout: `main` at `8e622f91` with the uncommitted SALIKHA prototype and this implementation.
Continues: [SALIKHA customer and organizer navigation](2026-12-03_15-08-33_salikha-navigation-preview.md)

## Result

Organizer and platform links open their own Astro documents. Organizer inquiry and conversation links keep the selected record through refresh, Back, and Forward. An unavailable ID hides record actions. Organizer entry and setup reuse session revalidation. Mobile workspace navigation skips closed controls and restores focus on dismissal. The legacy admin menu now marks its demo screens explicitly, and the Customers screen presents live API data.

The organizer Catalog reuses image cards and the shared editor. Markdown and bundled photos are saved to the browser-local catalog and shown on the storefront in that browser. The old homepage contact fragment, `/about`, the admin preview link, and the assistant fallback lead to `/packages#business-information`.

## Verification

Passed the web build, web/API/UI type checks, scoped lint, environment, web structure, design, and guidance checks. Focused suites passed 87 application tests and nine guidance fixtures. Repository-wide lint still reports existing violations in untouched files.

Chromium exercised customer and admin sign-in against the actual local API with a disposable PostgreSQL schema and synthetic accounts. It covered workspace entry and Back, cross-tab sign-out, the Customers API read, mobile drawer focus, missing record URLs, and catalog creation, editing, removal, reload, and storefront readback. The current build serves locally on port 4374 with its test API on 4375.

## Resume here

Open `/organizers/start`, choose the returning demo organizer, and open Catalog. Check the [frontend placement guide](../areas/frontend/references/project-structure.md) and [product scope](../business/product.md#current-implementation) before expanding the demo’s data or permissions.
