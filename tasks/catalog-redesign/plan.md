# Implementation Plan: Catalog Redesign & Canvas Cleanup — V1

Source specs: [spec/capability-map.md](../spec/capability-map.md) and the six module specs in `spec/` (`SPEC-catalog-data.md`, `SPEC-catalog-pages.md`, `SPEC-booking-intake.md`, `SPEC-quotations.md`, `SPEC-catalog-search.md`, `SPEC-canvas-cleanup.md`).

Task list: [tasks/catalog-redesign/todo.md](todo.md)

> Note: `tasks/plan.md` / `tasks/todo.md` at the repo root hold the completed sign-in plan. This plan lives in `tasks/catalog-redesign/` to preserve that record.

> **Decision (December 25, 2026):** the canvas and the old service pricing are removed completely, with no backfill, fallback or legacy support. The system is not live and holds only test data. Migration `20261225010000_remove_catalog_canvas_and_legacy_pricing` drops the columns; reset existing test databases with `pnpm db:reset`. This replaces any statement below about keeping, backfilling or auditing legacy canvas and price data.

## Overview

Replace the drag-and-drop catalog (canvas widgets + `react-grid-layout`) with structured catalog tables, organized editor/public pages, a corrected booking wizard (at-least-1-of-3 selection, per-service pax + duration), dual-limit `base_excess` pricing in quotations, updated AI search/knowledge indexing, and a gated final cleanup. Work proceeds module-by-module in the dependency order fixed by the capability map: `catalog-data` → (`catalog-pages`, `booking-intake`, `catalog-search`) → `quotations` → `canvas-cleanup`.

## Architecture Decisions

- **Vertical slices per module, foundation first.** `catalog-data` lands schema + shared contracts + persistence before any UI or pricing consumer, so every later module builds on typed, migrated columns.
- **One shared pricing helper.** `calculateBaseExcessTotalMinor` in `packages/contracts/src/catalog-service-terms.ts` is the single server-authoritative implementation of the dual-limit formula; quotations and any future surface consume it rather than re-deriving math.
- **Contracts carry the rule, not each surface.** At-least-1-of-3 selection and per-service `requestedPax`/duration validation live in `@event-management/contracts` schemas so wizard, drafts, chat, organizer editors, and server submit cannot drift.
- **Expand/contract for legacy columns.** New `*_minor` columns are added alongside legacy whole-peso/canvas columns; dropping them is deferred (see Out of Scope). `canvas` columns stay read-only until `canvas-cleanup` verifies zero unmigrated media.
- **Grouped checkpoints only.** Per user direction, tests are grouped at three checkpoints (A: data & pricing, B: flows/quotes/search, C: cleanup & regression) — no per-file micro-tests.
- **`rate` pricing mode is reserved, not enabled.** Enum value exists; every write path, picker, search filter, and quote rejects it until the user confirms semantics.

## Task List

### Phase 1: Foundation (`catalog-data`)

- [ ] Task 1: Catalog schema migration — `packages`, `services`, `venues`, `event_days_services.requested_pax`, `PricingMode` enum, constraints, and backfill
- [ ] Task 2: Shared contracts — dual-limit pricing helper, `packages.contents` / `venues.house_rules` schemas, catalog DTOs
- [ ] Task 3: Catalog persistence & cross-entity validation — package/service/venue write paths, `move-event-day` copies `requested_pax`

### Checkpoint A — Data & Pricing

- [ ] `pnpm db:validate && pnpm db:generate && pnpm db:check` clean; `pnpm --filter @event-management/api check` clean
- [ ] Grouped tests pass: `pnpm --filter @event-management/api test:packages` and `test:event-days` (migration/backfill, constraints, dual-limit table cases, `requested_pax` copy) with DB read-back evidence
- [ ] Human review before Phase 2

### Phase 2: Catalog surfaces (`catalog-pages`, in parallel-safe order)

- [ ] Task 4: Service + Venue organizer editors and public pages (structured forms, dual-limit fields, buffers, house rules)
- [ ] Task 5: Package Studio editor + Package Public page (`packages.contents` builder, linked venue, mockup-aligned public view)

### Phase 3: Booking intake (`booking-intake`)

- [ ] Task 6: Shared intake contracts + booking wizard — at-least-1-of-3, per-service `requestedPax` + duration, remove min-hours floor
- [ ] Task 7: API intake & remaining surfaces — drafts, chat messages, organizer day editors, manual booking days, reschedule replacements, `list-booking-event-days` / `inquiries/catalog` contents lookup

### Phase 4: Search & indexing (`catalog-search`)

- [ ] Task 8: Picker filter + AI search contracts + knowledge source/hash + booking facts (`requested_pax`)

### Phase 5: Quotations (`quotations`)

- [ ] Task 9: `daily-quotation` contents lookup + dual-limit pricing + revision hashes + send checks + immutable snapshots

### Checkpoint B — Flows, Quotes & Search

- [ ] Grouped suites pass: `test:booking-requests`, `test:conversational-booking`, `test:independent-event-days-api`, `test:day-change-requests`, `test:booking`, `test:quotations`, `test:booking-quotations`, `test:proposal-status`, `test:catalog-knowledge`, `test:organizer-assistant`
- [ ] One Playwright (`--workers=1`) journey: package-only / venue-only / services-only / combined bookings, shorter-than-included duration, hard-cap rejection, no double-charge on included service, private package hidden, stale-draft detection, immutable old quote
- [ ] Visual QA (Computer Use / Browser Use) on changed organizer + public pages, desktop and mobile
- [ ] Human review before Phase 6

### Phase 6: Cleanup (`canvas-cleanup`)

- [ ] Task 10: Extract `mediaSchema` + `sampleCatalogPhotoPaths` into `packages/contracts/src/catalog-media.ts`; update all importers
- [ ] Task 11: Remove `react-grid-layout`, `CatalogEditor`, `CatalogWidgetPalette`, `CatalogCanvas`, `.ui-catalog-canvas`, dead canvas utils — gated on zero remaining callers

### Checkpoint C — Cleanup & Regression

- [ ] Grep audit: zero active references to `react-grid-layout|CatalogEditor|CatalogWidgetPalette|CatalogCanvas|canvasServiceIds|ui-catalog-canvas`
- [ ] `pnpm check && pnpm build && pnpm build:edge && pnpm build:storybook` pass; `pnpm lint` clean
- [ ] Read-only media audit before touching `canvasContainsMedia`; smoke Playwright check on thumbnails, catalog views, quotation dialog
- [ ] Human review; plan complete

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Backfill loses canvas service links or pricing data | High | Task 1 backfill SQL reviewed against `canvasServiceIds`/`serviceTerms` readers; Checkpoint A grouped test asserts preservation before any reader switches |
| Double-charging included services during transition | High | `daily-quotation` keeps working until Task 9 swaps `canvasServiceIds` → `packages.contents`; Checkpoint B asserts no double-charge |
| `requested_pax` dropped in one intake surface (chat, organizer edit, reschedule) | High | Shared contract validator (Task 6) consumed by all surfaces (Task 7); Checkpoint B multi-surface journey |
| Deleting canvas code while a reader remains | High | Task 11 gated on grep audit = zero callers across `apps/` + `packages/`; media extraction (Task 10) precedes file deletion |
| Unmigrated media referenced only inside `canvas` JSONB gets orphaned | High | Read-only `media_assets` audit before removing `canvasContainsMedia`; keep guard if any canvas-only references exist |
| Open questions change schema/contracts mid-build | Med | Tasks 1–3 encode confirmed decisions only; `rate` mode, legacy column drops, venue overtime auto-calc, and mockup canonical choice are fenced behind spec open questions — confirm before the affected task starts |
| Spec worktree lacks `node_modules` (fresh checkout) | Low | Run `pnpm install` once in this worktree before first verification command |

## Open Questions

Carried from `spec/capability-map.md` — resolve before the affected task, not before planning:

1. Package editor mockup: `Salikha-Package-Studio.html` vs `classic-debut-package.html` — canonical? (blocks Task 5 polish, not Task 4)
2. Legacy money/canvas columns: keep nullable through V1 or drop in `canvas-cleanup`? (affects Tasks 1, 11)
3. Wizard defaults: prefill `requestedPax`/`requestedHours` from day values? Decimal hours allowed? (affects Task 6)
4. Venue overtime in V1 quotes: auto-calculate or reference-only? Breakdown in `day_snapshot` JSONB vs new columns? (affects Task 9)
5. Custom/private package editing: reuse Package Studio with private badge? (affects Task 5)
6. Per-spec extras: `packages.venue_id` delete behavior, `services.category` constraint style (Task 1); AI `pricingType` enum transition, venue knowledge indexing (Task 8); unmigrated canvas-only media + `canvas` column drops (Tasks 10–11)
