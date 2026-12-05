# Organizer workspace picker

Started: 2026-12-05T10:54:23+08:00
Updated: 2026-12-05T11:07:00+08:00
Status: complete locally
Scope: Implement the approved organizer mode picker and verify account-specific navigation on an isolated local stack.
Checkout: `main` based on `e255e183`, with the tested picker commit `503b1272` and the selected-setup follow-up.
Continues: [Organizer owner memberships](2026-12-05_10-39-30_organizer-owner-memberships.md)

## Result

Organizer mode opens `/app/organizers` for all eligible accounts, including those with one workspace. Each card shows the business and the signed-in account’s Admin or Owner membership. The [picker](../../apps/web/src/pages/app/organizers/index.astro) uses the business-and-role card pattern from [Posh’s My Organizations](https://mobbin.com/screens/edc892d2-441f-48d4-aa2b-3236a825652a) with SALIKHA’s shared heading, badge, icon, and theme. Cards open their authorized workspace by stable ID. The setup form now includes that ID when it saves so the selected business is named even when the account also has a pending owner membership.

## Verification

Built and served the integrated Astro app and Supabase Edge API with an isolated PostgreSQL database provisioned from the existing Prisma migrations. Chromium exercised password sign-in, both membership badges, desktop keyboard navigation, a single mobile card and touch interaction, saved mode, reload, Back, direct links, and naming the selected workspace. It also checked pending and unrelated access, a customer-only session, and signed-out entry. The chief verified membership revocation on the isolated branch. The integrated API and navigation suites passed 57 tests. The web and API type checks, build, changed-file lint, and guidance checks passed. Workspace-wide `pnpm check` stopped at 14 lint errors in untouched files.

## Resume here

Start with [identity rules](../business/identity.md) and [workspace routing](../areas/frontend/references/pages-and-structure.md). For a local retest, sign in with a fixture account that has an activated owner or admin membership and select Organizer. Compare the cards to the account’s `/v1/me` response and open each selected workspace. Hosted verification remains outstanding.
