# SALIKHA navigation and role dashboards

Started: 2026-12-03T14:56:58+08:00
Updated: 2026-12-03T14:56:58+08:00
Status: complete
Scope: Routing investigation and handoff. The next conversation starts with a read-only plan.
Checkout: `main` at `8e622f91` in `/home/zxero/Documents/projects/event_management_v2`. The combined website prototype includes uncommitted and untracked files. Open this worktree directly.
Continues: [Customer catalog browsing](2026-11-14_11-29-00_customer-catalog-browsing.md)

## Current findings

- The previous AMAC homepage featured packages, services, showcases and chat. The SALIKHA homepage now leads with organizer discovery. The original `/packages`, `/services` and detail URLs survive, but their entry points disappeared from the platform header. Compare `git show HEAD:apps/web/src/pages/index.astro` with the [working homepage](../../apps/web/src/pages/index.astro) and [header](../../apps/web/src/layouts/SalikhaDocument.astro).
- Storefront catalog links retain the business slug. **Sign in** opens plain `/login` and drops the business and listing. Mock inquiries go to that organizer’s browser-local inbox. The existing customer flow has separate package-request, draft-resume and guest-chat continuations. [Storefront](../../apps/web/src/components/public/site/OrganizerStorefront.tsx) · [Sign-in routing](../../apps/web/src/components/app/App.tsx)
- The mock workspace picker lists every demo business. The public footer and picker link to Super Admin. Real sign-in recognizes customer and legacy admin accounts. Legacy admin lands at `/app/overview`. Platform staff access needs a distinct permission in a future backend phase. [Account routes](../../apps/web/src/components/app/routes.ts) · [Prototype scope](../business/product.md#current-implementation)

## Proposed changes, in order

1. **Public browsing.** Restore **Packages** and **Services** at `/#packages` and `/#services`. Label each card with its organizer and link directly to its listing, e.g. `/o/styled-by-amac/packages/the-garden-reception`. Keep `/organizers` for directory browsing and preserve old AMAC bookmarks. Reuse the familiar storefront design, showcases and inquiry entry points under `/o/:slug`.
2. **Customer account.** Keep one sign-in and the existing Home, My events, Catalogs, Messages and Profile destinations. Default to `/app/home` on ordinary customer sign-in. Preserve the selected organizer and listing when resuming an inquiry. People with both roles can switch between **My events** and **My business**.
3. **New and returning organizers.** On `/for-organizers`, offer **Create workspace** (`/organizers/start`) and **Open my workspace**. Show plans at `/pricing`. **My business** opens the organizer’s stable `/app/organizers/:id` before payment. Use the `/app/organizers` picker only for multiple managed businesses. Keep verification → approval → simulated checkout with a 10-minute slug hold → activation claims the slug → publish at `/o/:slug`.
4. **SALIKHA staff.** Use an internal `/app/platform` entry and `/app/platform/organizers` for reviews. Remove Super Admin shortcuts from public and organizer navigation. In the mock, hiding a link changes navigation only. Real staff permissions and organizer membership checks belong to later API work.

## Verification

The current preview returned HTTP 200 at `http://localhost:4363/`. The 11 existing navigation and mock checkout tests passed. The earlier browser walkthrough reached a package from the storefront and reproduced the lost sign-in context. It could not complete live customer sign-in against this frontend-only preview.

## Resume here

First return a page-by-page **keep / change / add** plan. Limit the proposed implementation to the website and browser-local mock data. Reserve API, database, payment integration and production authorization for later. Once edits are authorized, verify desktop and mobile customer discovery, inquiry continuation, unpaid organizer re-entry, business selection, slug claim and publishing, and staff review from its internal entry.
