# Gather platform preview

Started: 2026-11-28T00:59:10+08:00
Updated: 2026-11-28T01:26:57+08:00
Status: complete
Scope: Gather platform pages, shared-session customer activity and browser-local organizer onboarding and review. The owning chief authorized a local merge into main after branding. No push or shared database writes.
Checkout: chief/v3-platform from 97fb5eec, merged locally into main at 16ac7bf31c1c267d7e2739a9bd38b37a56e23653
Continues: none

## Goal

Give customers a platform home, organizer directory and cross-organizer account view. Give organizers a way to demonstrate plan selection, subscription activation and business verification through a browser-local review console.

## Result

The Gather pages link to AMAC and Luna Events and share the existing UI package and session provider. The customer activity view consumes the agreed aggregate bookings response and uses its returned workspace links. Organizer setup and the demo console share an account-specific application in browser storage.

## Changes or findings

- The public home leads to the directory and plans. Pricing starts onboarding with the chosen Studio or Team plan.
- The demo console accepts submitted cases for review, approval, or decline. Declined cases can be resubmitted.
- The branding branch supplies the former organizer homepage and shared organizer identity. The platform uses its direct typed exports for server defaults and browser overrides.

## Decisions

Only submitted verifications enter the demo queue. Demo decisions grant no account role or organizer access.

## Verification

The local web server at http://localhost:4322/ uses the assigned checkout and its isolated Node API and PostgreSQL. Browser checks covered desktop and narrow marketing layouts, real account creation and session restore, logout, different accounts in the same browser, review outcomes, refresh persistence and keyboard focus. Browser checks at 1280×800, 390×844 and 320×720 found no horizontal overflow. A frontend-only check with the actual branding module from 115fdd89 applied an AMAC name, logo and palette after reload while leaving Luna independent. The catalog, proposal, environment and guidance fixture suites passed. Full lint and guidance validation reported existing failures outside the platform changes.

The integrated Node production build passed desktop and phone directory checks, local branding override and reset, and the Studio decline, resubmission and approval flow with a real local session. Both storefronts returned branded HTML through read-only requests against the operations test API.

## Remaining work

The integrated baseline API still lacks the aggregate endpoint and the platform login return. Operations adds those paths and the shared customer activity type.

## Resume here

After the operations merge, use the shared booking DTO and verify sign-in returns to the requested platform page. Register or sign in, submit an inquiry to each organizer, then open My Gather and follow both returned inquiry links.
