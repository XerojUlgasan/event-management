# Database seed

Start local PostgreSQL with `pnpm db:up` or use the local Supabase database started by `pnpm dev`. Set `SUPABASE_DB_URL` in `apps/api/.env` or the command environment to the local database used by the app.

```sh
pnpm db:deploy
pnpm db:seed
```

`pnpm db:seed` populates Gather’s AMAC and Luna workspaces in one transaction. Each includes a business profile, an organizer admin, a published package and service, and a showcase with a cover and ordered gallery. The organizer migration also gives each workspace default assistant settings when its organizer record is created. The seed supplies a shared customer account and uses bundled sample images. It requires no R2 or Firebase configuration.

Find the demo logins in [local fixture accounts](../context-factory/workflows/qa/references/accounts.md). The [isolated organizer command](../context-factory/workflows/implement/references/development.md#gather-organizer-fixtures) can use a custom demo password on a dedicated local port.

## Repeat runs and collisions

Fixtures use stable IDs. Reruns insert missing fixtures and preserve existing records, including passwords, catalog edits, archive state, and gallery order. An existing organizer with a conflicting slug keeps its ownership. The seed grants admin memberships only to its fixture user IDs. Records already in the database are retained.

## AI catalog demo

Organizer catalog filters and detail reads work with the seed data. Seed writes do not schedule indexing. To prepare semantic ranking, review the database and provider configuration before running the paid [catalog embedding backfill](../context-factory/workflows/implement/references/development.md#configuration).

## Catalog and account cleanup migration impact

Migration `20261114151517_complete_catalog_staff_removal` removes the obsolete staff role and staff tables, converts former staff and undesignated administrators to customers, revokes sessions for converted accounts, and keeps only designated System Administrators as administrators. At that stage it removes venue-catalog records and their pages while preserving pages owned by packages or services, plus shared media. It also drops coordinator and checklist-delivery metadata. Migration `20261116072801_embed_catalog_canvas` later embeds the remaining canvases in their package/service owners and drops the page/section/widget tables. Follow-up migration `20261114154206_remove_event_checklists` drops the event-checklist table and content validator, removing saved task definitions and progress. Historical migration files remain unchanged as evidence of the earlier schema.

After applying the migration, use the existing stale-media cleanup command if unreferenced storage objects should be removed:

```sh
pnpm --filter @event-management/api media:cleanup
```

The cleanup command removes stale media only; it is separate from the migration and should be run against the intended storage environment.

## Entity-owned catalog canvas migration impact

Migration `20261116072801_embed_catalog_canvas` adds `packages.canvas` and `services.canvas`, backfills each owner's sections and widgets in display order while preserving section/widget IDs, fields, and media IDs, then drops `catalog_widgets`, `catalog_sections`, and `catalog_pages`. It preserves package/service owner timestamps, `media_assets`, uploaded Storage objects, and the relational assignments present at that stage. Migration `20261118121512_remove_package_services` later drops those assignments and clears affected derived overview chunks; it preserves the seeded records and canvases. Apply it with the matching API; the [database guidance](../context-factory/areas/api/references/database-and-migrations.md) describes the new storage contract.

## Package-canvas migration impact

Migration `20261102130000_package_canvas` intentionally removes existing package data, package version history and service assignments, booking requests and status history, and conversations/messages linked to booking requests. General conversations and their messages remain. This migration runs before seeding on an existing database; the seed itself does not perform this cleanup. Review and back up relevant data before applying the migration to a database that contains records.

## Verify with a disposable database

The seed test runs the root command twice on a freshly migrated local PostgreSQL database. It checks both organizer API responses, scoped fixtures, unchanged unscoped data, and preservation of an edited organizer on rerun. Separate media tests cover uploaded assets with a local storage test double.

```sh
pnpm --filter @event-management/api exec tsx --test tests/seed.test.ts tests/seed-showcases.test.ts
```
