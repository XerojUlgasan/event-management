# SALIKHA customer and organizer navigation

Started: 2026-12-03T15:08:33+08:00
Updated: 2026-12-03T15:32:18+08:00
Status: complete
Scope: Website navigation and a tunneled mock preview.
Checkout: Current `main` worktree at `8e622f91`, including its uncommitted prototype.
Continues: [Navigation handoff](2026-12-03_14-56-58_salikha-navigation-handoff.md)

## Result

The homepage shows packages, services and showcases with the business name and the organizer’s own detail URL. Storefronts reuse the original AMAC hero, catalog cards and showcase covers. Signing in during an inquiry restores its organizer, listing and editable fields in the same tab.

**For organizers** offers workspace creation, plan comparison and returning-account sign-in. Re-entry opens setup, the sole managed workspace or a filtered picker. Signed-in customers switch between **My business** and **My events**. The staff review entry is `/app/platform`. Verification, checkout, publication, organizer ownership and inquiry submission remain browser-local simulations. The [product reference](../business/product.md#current-implementation) describes the boundaries.

## Verification

The web build, Astro check, scoped ESLint, web structure and design checks passed. All 66 catalog, routing, workspace re-entry, checkout and inquiry tests passed. A separate legacy administrator sign-in returned to `/app/overview`. Chromium exercised registration from an open inquiry, restored fields, the legacy catalog URLs, zero/one/multiple workspaces, returning-account sign-in, account switching, staff review, the slug hold and claim, publication and inquiry review. Desktop and mobile journeys were exercised locally and through the Cloudflare tunnel.

## Preview runtime

The existing `salikha-web-preview` and `salikha-web-tunnel` user services serve this checkout on port 4363. For the legacy customer journeys, `salikha-nav-demo-api` runs the existing API against the isolated `salikha-nav-demo-db` container. The preview contains sample listings and permits test-account registration. Runtime configuration is outside the repository. Organizer and inquiry mock data is specific to the browser and origin used during the walkthrough.

## Resume here

To repeat the walkthrough, start at `/` for catalog browsing and `/for-organizers` for workspace setup. Open the staff review in another tab of the same browser on the same origin, then return to the workspace to activate and publish.
