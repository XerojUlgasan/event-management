# Gather platform preview

Started: 2026-11-28T00:59:10+08:00
Updated: 2026-11-28T01:18:00+08:00
Status: complete
Scope: Gather platform pages, shared-session customer activity and browser-local organizer onboarding and review. No push, merge into main, or use of a shared database.
Checkout: chief/v3-platform from 97fb5eec
Continues: none

## Goal

Give customers a platform home, organizer directory and cross-organizer account view. Give organizers a way to demonstrate plan selection, subscription activation and business verification through a browser-local review console.

## Result

The Gather pages link to AMAC and Luna Events and share the existing UI package and session provider. The customer activity view consumes the agreed aggregate bookings response and uses its returned workspace links. Organizer setup and the demo console share an account-specific application in browser storage.

## Changes or findings

- The public home leads to the directory and plans. Pricing starts onboarding with the chosen Studio or Team plan.
- The demo console accepts submitted cases for review, approval, or decline. Declined cases can be resubmitted.
- The branding branch owns the former organizer homepage and supplies organizer names, logos and colors when combined with this branch.

## Decisions

Only submitted verifications enter the demo queue. Demo decisions grant no account role or organizer access.

## Verification

The local web server at http://localhost:4322/ uses the assigned checkout and its isolated Node API and PostgreSQL. Browser checks covered desktop and narrow marketing layouts, real account creation and session restore, logout, different accounts in the same browser, review outcomes, refresh persistence and keyboard focus. Browser checks at 1280×800, 390×844 and 320×720 found no horizontal overflow. A frontend-only check with the actual branding module from 115fdd89 applied an AMAC name, logo and palette after reload while leaving Luna independent. The catalog, proposal, environment and guidance fixture suites passed. Full lint and guidance validation reported existing failures outside the platform changes.

## Remaining work

The isolated base API lacks the aggregate endpoint and the platform login return. Combine the branding and operations commits before verifying live storefront navigation, browser branding edits and two-organizer account activity.

## Resume here

Once the branding commit is on main and the merge slot is assigned, replace the platform’s optional branding import and branch-only fallback types with the shared typed exports. Build from the combined checkout. Register or sign in, submit an inquiry to each organizer, then open My Gather and follow both returned inquiry links. Change one organizer’s name or logo in the studio and reload the directory.
