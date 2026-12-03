# Venue migration and seed

Started: 2026-12-03T18:45:48+08:00
Updated: 2026-12-03T19:01:10+08:00
Status: complete
Scope: Add and verify venue storage and demo fixtures before the broader organizer and account dataset.
Checkout: Current main at `cadc2165` with uncommitted venue changes integrated from `bae524c0`.
Continues: [Curated catalog seeds](2026-11-18_20-49-00_curated-catalog-seeds.md)

## Goal

Deliver an additive venue migration and a repeatable seed using the package and service catalog conventions.

## Result

The [migration](../../apps/api/prisma/migrations/20261203105127_add_venues/migration.sql) adds organizer-owned venues with scoped slugs, optional location and capacity, a catalog canvas, and a same-organizer thumbnail. The [seed](../../apps/api/src/db/seed/venues.ts) creates three fictional Philippine listings with six attributed photos from the bundled collection. Published venue photos use the existing public media route. Cleanup retains photos referenced by draft and archived venues.

## Verification

The isolated database upgrade preserved the existing package, service, inquiry, and media rows. `pnpm db:seed` added three venues and six photos. A second run preserved the IDs and an edited, archived fixture. The 37 focused API tests and nine guidance tests passed. Prisma validation, schema diff, generated-type verification, and API type checking passed. The thumbnail deletion test confirmed that PostgreSQL clears the nullable thumbnail without clearing the organizer.

## Resume here

The worktree's local Supabase database has all 100 migrations applied. It has zero organizers and venues. Seed verification used disposable PostgreSQL and local test storage. Start the broader demo dataset from the [organizer ownership prerequisites](../areas/api/references/database-and-migrations.md#organizer-ownership) and [seed entry point](../../apps/api/src/db/seed.ts). Venue browsing, editing, and platform sign-in require separate implementation.
