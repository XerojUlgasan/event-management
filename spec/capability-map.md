# Capability Map: Catalog Redesign & Canvas Cleanup — V1

Base branch: `main` (`a153a55f`) · Spec branch: `feat/catalog-redesign-specs`

> **Decision (December 25, 2026):** the canvas and the old service pricing are removed completely, with no backfill, fallback or legacy support. The system is not live and holds only test data. Migration `20261225010000_remove_catalog_canvas_and_legacy_pricing` drops the columns; reset existing test databases with `pnpm db:reset`. This replaces any statement below about keeping, backfilling or auditing legacy canvas and price data.

## Main Changes (At a Glance)

1. **Drag-and-drop / canvas cleanup** — Remove `react-grid-layout`, the widget palette, `CatalogEditor`, the legacy `CatalogCanvas` renderer, and `.ui-catalog-canvas` styles after all readers migrate, while extracting and preserving non-canvas media helpers (`mediaSchema`, `sampleCatalogPhotoPaths`) and uploaded media reference checks.
2. **Catalog database tables + per-service pax** — Upgrade `packages`, `services`, and `venues` with structured fields, centavo `*_minor` pricing columns, dual-limit (`pax` + `minutes`) `base_excess` rules, `packages.contents`, `package_services`, and `venues.house_rules`. Add `event_days_services.requested_pax` (Option B) so each selected service carries its own pax and duration.
3. **Catalog organizer editors & public pages** — Replace the drag-and-drop editor and public canvas views with structured Package Studio, Service Organizer/Public, and Venue Organizer/Public layouts aligned with the approved HTML mockups and dual-limit pricing.
4. **Booking wizard & intake consistency** — Allow any non-empty subset of **package, venue, and/or services (at least 1 of the 3)**; collect separate `pax` and duration per service; remove the minimum-hours bug that blocked durations shorter than `included_minutes`; keep drafts, chat messages, organizer editors, reschedule replacements, and manual booking days aligned.
5. **Quotations & pricing** — Replace `canvasServiceIds` inclusion lookup with `package_services` and resolve package-specific terms to avoid double-charging included services; compute dual `pax` + `minutes` `base_excess` pricing and hard-limit checks using per-service selections; update stale-draft hashes; keep sent/confirmed snapshots immutable.
6. **Catalog picker, AI search & knowledge indexing** — Remove the `hourly_rate_pesos IS NOT NULL` restriction from the booking service picker; update AI search filters and knowledge indexing to read structured catalog fields and dual limits instead of canvas widgets; keep private/custom packages excluded from public search.

## Module Map

| Module id | Responsibility | Depends on | Spec | Primary source areas |
| --- | --- | --- | --- | --- |
| `catalog-data` | Schema changes on `packages`, `services`, `venues`, and `event_days_services.requested_pax`; shared dual-limit pricing & `contents` contracts; centavo rules; backfill & reschedule copying | — | [SPEC-catalog-data.md](SPEC-catalog-data.md) | `apps/api/prisma/schema.prisma`, `packages/contracts/src/catalog-service-terms.ts`, `apps/api/src/services/event-days/move-event-day.ts` |
| `catalog-pages` | Replace drag-and-drop organizer editors and public canvas pages with structured Package Studio, Service Organizer/Public, and Venue Organizer/Public layouts | `catalog-data` | [SPEC-catalog-pages.md](SPEC-catalog-pages.md) | `apps/web/src/components/catalog/*`, `apps/web/src/components/workspaces/organizer/catalog/VenueEditor.tsx`, `/home/zxero/Downloads/Salikha-*.html` |
| `booking-intake` | At-least-1-of-3 selection rule; per-service `pax` + duration (Option B); remove min-hours block; sync wizard, drafts, chat, organizer day editors, and reschedule replacements | `catalog-data` | [SPEC-booking-intake.md](SPEC-booking-intake.md) | `apps/web/src/components/booking-requests/*`, `apps/web/src/components/workspaces/organizer/operations/*`, `apps/api/src/data/booking-requests/*`, `apps/api/src/services/booking-requests/*` |
| `quotations` | Replace `canvasServiceIds` with `package_services`; compute dual-limit `base_excess` pricing; update stale-draft hashes; preserve immutable sent/confirmed snapshots | `catalog-data`, `booking-intake` | [SPEC-quotations.md](SPEC-quotations.md) | `apps/api/src/services/quotations/*`, `apps/api/src/data/quotations/find-quotation.ts`, `packages/contracts/src/quotations.ts` |
| `catalog-search` | Remove hourly-only picker filter; update AI search contracts, structured catalog queries, and knowledge indexing/hashes; exclude private/custom packages | `catalog-data` | [SPEC-catalog-search.md](SPEC-catalog-search.md) | `apps/api/src/data/services/list-public-services-page.ts`, `apps/api/src/services/ai/*`, `apps/api/src/data/ai/*` |
| `canvas-cleanup` | Retire `react-grid-layout`, widget palette, `CatalogEditor`, `CatalogCanvas`, and `.ui-catalog-canvas`; extract `mediaSchema` and `sampleCatalogPhotoPaths`; preserve uploaded media reference checks | `catalog-data`, `catalog-pages`, `booking-intake`, `quotations`, `catalog-search` | [SPEC-canvas-cleanup.md](SPEC-canvas-cleanup.md) | `apps/web/package.json`, `packages/contracts/src/catalog-canvas.ts`, `packages/ui/src/organisms/CatalogCanvas.tsx`, `apps/api/src/data/catalog-media/has-catalog-media-reference.ts`, `apps/web/src/styles/quotations/quotations.css` |

## Build Order & Dependency Direction

```mermaid
flowchart LR
  catalog-data["catalog-data"]
  catalog-pages["catalog-pages"]
  booking-intake["booking-intake"]
  catalog-search["catalog-search"]
  quotations["quotations"]
  canvas-cleanup["canvas-cleanup"]

  catalog-data --> catalog-pages
  catalog-data --> booking-intake
  catalog-data --> catalog-search
  catalog-data --> quotations
  booking-intake --> quotations
  catalog-pages --> canvas-cleanup
  booking-intake --> canvas-cleanup
  catalog-search --> canvas-cleanup
  quotations --> canvas-cleanup
```

Sequence: `catalog-data` → (`catalog-pages`, `booking-intake`, `catalog-search` in parallel or sequentially) → `quotations` → `canvas-cleanup`.

No cycles. Shared contracts live in provider modules (`catalog-data` owns catalog schemas and dual-limit pricing math; `booking-intake` owns per-service selection validation; `quotations` consumes both).

## Grouped Testing Checkpoints (Minimal Tests)

Tests are intentionally **grouped at three major checkpoints** instead of redundant per-file micro-tests. Follow `/home/zxero/.codex/testing.md` for execution rules (Playwright headless Chromium `--workers=1` for functional browser flows, Computer Use / Browser Use for visual QA, API/DB read-back where affected).

| Checkpoint | Modules covered | Focus & key checks |
| --- | --- | --- |
| **Checkpoint A — Data & Pricing** | `catalog-data` | One grouped migration + schema + pricing suite: column/FK/CHECK constraints, centavo math, dual `pax` + `minutes` `base_excess` formula (including `NULL` bounds, shorter-than-included charging base price, and hard-limit rejection), `packages.contents` validation, `move-event-day` copying `requested_pax`, and backfill preservation. |
| **Checkpoint B — Flows, Quotes & Search** | `catalog-pages`, `booking-intake`, `quotations`, `catalog-search` | One grouped end-to-end flow check (API + Playwright + visual inspection): organizer edits Package/Service/Venue and public pages render structured layouts; customer books package-only, venue-only, service-only, and combined multi-day requests with Option B per-service `pax` + duration (including shorter than included); quote calculates dual excess with zero double-charging of `package_services` inclusions; old sent/confirmed quotes remain unchanged; booking picker and AI search return non-hourly services and exclude private packages. |
| **Checkpoint C — Cleanup & Regression** | `canvas-cleanup` | Zero remaining active imports of `react-grid-layout`, `CatalogEditor`, `CatalogWidgetPalette`, `CatalogCanvas`, or `.ui-catalog-canvas`; `mediaSchema`, `sampleCatalogPhotoPaths`, and uploaded media reference checks still work; full typecheck, lint, web/api builds, and catalog media cleanup safety check pass. |

## Confirmed Decisions

- **4th table change (Option B):** `event_days_services.requested_pax` is added so each selected service can carry its own `pax` and duration independently of the event day's `guest_count`.
- **Dual-limit service rule:** Whichever hard maximum (`maximum_pax` or `maximum_minutes`) is reached first ends the service. `included_pax` and `included_minutes` only determine when excess charges start (never minimums). `NULL` included means no excess charge on that side; `NULL` maximum means no hard cap.
- **Booking selection rule:** Any combination of package, venue, and/or services, with **at least 1 of the 3** selected.
- **Historical quotes:** Existing sent and confirmed quotation snapshots stay immutable.
- **Spec format & scope:** Grouped checks at big checkpoints only; cleanups included; no application edits until spec approval.

## Out of Scope (Deferred)

- **`rate` pricing mode** — Enum value reserved in DB, rejected/disabled in forms, API, and quotes until the user confirms exact rate-only rules.
- **Payment collection / proof-of-payment confirmation gate** — `default_down_payment_minor` only stores a catalog default; no change to confirmation gates or Xendit flows.
- **Database-level hard concurrency locking for venue buffers** — `setup_minutes` and `cleanup_minutes` inform feasibility review only; no exclusion constraints or booking-lock concurrency redesign in V1.

## Open Questions (Cross-Module)

1. **Package mockup naming:** Package Public is covered by `/home/zxero/Downloads/Classic-Debut-Public-Preview.html`, and a supplementary Package builder mockup exists at `/home/zxero/Downloads/classic-debut-package.html` (alongside `Salikha-Package-Studio.html`). Confirm which of the two package editor mockups is canonical before implementation. (See [SPEC-catalog-pages.md](SPEC-catalog-pages.md).)
2. **Legacy money column transition:** `packages.price` and `venues.fixed_price_pesos` stay whole pesos per confirmed schema while new `*_minor` columns use centavos. Confirm whether `services.hourly_rate_pesos`, `services.fixed_price_pesos`, and `services.included_hours` stay nullable during rollout for legacy reads/rollback or are dropped inside `canvas-cleanup`. (See [SPEC-catalog-data.md](SPEC-catalog-data.md).)
3. **Default starting hours & pax in booking wizard:** Confirm whether newly added services default `requestedPax` to the event day's `guestCount` and `requestedHours` to the event day's length (editable down below `included_minutes`). (See [SPEC-booking-intake.md](SPEC-booking-intake.md).)
4. **Venue overtime pricing in quotes:** `venues` gains `included_minutes` and `overtime_rate_minor`. Confirm whether V1 quotes automatically compute venue overtime from day schedule length or display it as reference terms only until explicitly confirmed. (See [SPEC-quotations.md](SPEC-quotations.md).)
5. **Custom/private package editing:** Confirm whether private packages (`package_type = 'custom'`) reuse the new Package Studio layout with private visibility enforced. (See [SPEC-catalog-pages.md](SPEC-catalog-pages.md).)
