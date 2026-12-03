# SALIKHA three-organizer rollout

Started: 2026-12-03T20:25:20+08:00
Updated: 2026-12-03T20:54:00+08:00
Status: complete
Scope: Implement and verify the three-organizer rollout on the existing local stack.
Checkout: `main` at `cadc2165` with the user’s venue and R2 changes plus the rollout working-tree changes.
Continues: [Venue migration and seed](2026-12-03_19-01-10_venue-migration-and-seed.md)

## Goal

Provide one Super Admin, three organizer admins, and ten customers. Exercise their normal sign-in, organizer and customer permissions, storefront inquiry and reply, and draft-to-published venue in the running checkout.

## Result

The Super Admin dashboard reads three saved businesses. Organizer workspace authorization comes from saved memberships. The organizer catalog manages venues and shows the business’s saved packages, services, and showcases. Operational views show scoped inquiries, messages, quotations, and scheduled days. The inquiry reply and published venue remain available as examples in the local database.

## Decisions

Styled by AMAC remains the first business and keeps its existing data. The other two are Dapithapon Coastal Events and Luntian Studio Events. Approval and suspension are pending business rules. The older single-store admin routes remain restricted to single-store mode.

## Verification

The running Edge function used local Supabase PostgreSQL on loopback port 54322. The venue migration was already present. Applied `20261203123000_add_super_admin_role` and `20261203123100_scope_conversation_realtime_to_organizer`. Two standard seed runs produced identical fingerprints for rollout accounts, organizers, memberships, venues, media, and rollout inquiries. The local R2 prefix fix was verified against the existing bucket after copying affected objects to their expected keys.

Chromium verified all 14 login destinations, access denials, a saved inquiry and reply after refresh and fresh login, and venue creation, editing, and publication after reload and fresh visitor access. Quotations and schedules rendered for each business. Focused PostgreSQL, Edge, catalog, storage, navigation, and guidance checks passed. Repository-wide lint reported 18 existing whitespace errors.

## Resume here

Open [local sign-in](http://localhost:4321/login) with the [rollout fixture accounts](../workflows/qa/references/accounts.md#salikha-rollout). Keep the local Supabase and R2 services running. Quotations and schedules have read views in the rollout organizer workspace.
