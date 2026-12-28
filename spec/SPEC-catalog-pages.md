# Spec: Catalog Organizer Editors & Public Pages (`catalog-pages`) — V1

> **Decision (December 25, 2026):** the canvas and the old service pricing are removed completely, with no backfill, fallback or legacy support. The system is not live and holds only test data. Migration `20261225010000_remove_catalog_canvas_and_legacy_pricing` drops the columns; reset existing test databases with `pnpm db:reset`. This replaces any statement below about keeping, backfilling or auditing legacy canvas and price data.

## Objective

Replace the drag-and-drop `CatalogEditor` and legacy public `CatalogCanvas` pages with structured, form-driven organizer editors and public detail views aligned with the approved HTML mockups and the new `catalog-data` schema.

Success means:
- Organizers edit Packages, Services, and Venues through structured forms (no grid drag-and-drop, no widget palette).
- Public Package, Service, and Venue pages render structured inclusions, exclusions, dual pricing limits (`pax` + `minutes`), venue buffers/house rules, and preserved galleries/thumbnails.
- Private/custom packages (`package_type = 'custom'`) remain hidden from public pages and searchable lists while staying editable/viewable by their authorized organizer and customer.

## Tech Stack

- Astro (`^7.4.1`), React (`^19.3.1`), Tailwind CSS (`^4.3.3`)
- Workspace packages: `@event-management/contracts`, `@event-management/theme`, `@event-management/ui`
- TypeScript (`6.0.3`), `@astrojs/check` (`^0.9.11`)

## Commands

- Dev web: `pnpm dev:web`
- Typecheck web & UI: `pnpm --filter @event-management/web check && pnpm --filter @event-management/ui check`
- Build web: `pnpm --filter @event-management/web build`
- Grouped catalog web checks (Checkpoint B): `pnpm --filter @event-management/web test:catalog`
- Web structure check: `pnpm check:web-structure`
- Lint: `pnpm lint`

## Project Structure

- `apps/web/src/components/catalog/` — `PackageEditor.tsx`, `ServiceEditor.tsx`, `PackageDetailsFields.tsx`, `ServiceDetailsFields.tsx`, `PackageMediaSettings.tsx`, `ThumbnailField.tsx`, `CatalogContent.tsx`, `CatalogDetailSurface.tsx`, `CatalogDetailPreview.tsx`, `PackagePreview.tsx`, `PublicCatalog.tsx`, `PublicServiceCatalog.tsx`, `OrganizerCatalogCards.tsx`
- `apps/web/src/components/workspaces/organizer/catalog/` — `OrganizerCatalogWorkspace.tsx`, `VenueEditor.tsx`, `DemoOrganizerCatalog.tsx`
- `apps/web/src/components/public/site/OrganizerStorefront.tsx` — storefront catalog cards & links
- `apps/web/src/pages/` — Astro routes for organizer catalog and public catalog detail pages
- `apps/web/src/lib/services/catalog/use-thumbnail.ts` — thumbnail upload hook (imports `mediaSchema`)
- `apps/api/src/controllers/{packages,services,venues}/` — structured read/write DTO handlers

### Approved Reference Mockups (`/home/zxero/Downloads/`)

| Screen | Reference HTML file | Status |
| --- | --- | --- |
| Package Organizer (Studio) | `/home/zxero/Downloads/Salikha-Package-Studio.html` | Present |
| Package Organizer (builder example) | `/home/zxero/Downloads/classic-debut-package.html` | Present (supplementary) |
| Package Public | `/home/zxero/Downloads/Classic-Debut-Public-Preview.html` | Present |
| Service Organizer | `/home/zxero/Downloads/Salikha-Service-Organizer.html` | Present |
| Service Public | `/home/zxero/Downloads/Salikha-Service-Public.html` | Present |
| Venue Organizer | `/home/zxero/Downloads/Salikha-Venue-Organizer.html` | Present |
| Venue Public | `/home/zxero/Downloads/Salikha-Venue-Public.html` | Present |

### Required Updates Over Mockups

- **Package Studio:** Add optional dual `pax` and `minutes` inputs on linked service inclusions (`{ type: "service", service_id, pax?, minutes? }`), keep `quantity` + `unit` (`pax | hour | item | team | event`) on plain item inclusions, keep plain-text notes and exclusions, add `duration_minutes`, `default_down_payment_minor`, linked `venue_id` (same-organizer dropdown) + `venue_is_optional` checkbox. Reconcile `Salikha-Package-Studio.html` and `classic-debut-package.html` into one editor layout.
- **Package service settings:** Each included service follows its pinned standalone configuration or uses the package’s own settings. Updating a service pin moves it to the latest version. Show the resolved base price crossed out and never add it to the package total.
- **Package Public (`Classic-Debut-Public-Preview.html`):** Render hero/description, "What's included" (resolving linked `service_id` names and `pax`/`minutes` quantities from `services`), "What's excluded", optional add-ons, linked venue details (`venue_id`, optional flag), pricing (`price` in whole pesos + `default_down_payment_minor`), and the inquiry CTA. Keep `custom` packages hidden.
- **Service Organizer & Public:** Show `category`, `provider_type` (`in_house | supplier`), `available_quantity` + `available_unit`, `minimum_lead_days`, `pricing_mode` (`fixed`, `base_excess`, or `rate`), `base_price_minor`, `included_pax`, `included_minutes`, `extra_pax_rate_minor`, `extra_hour_rate_minor`. Services have no minimum or maximum guests or hours; included values only mark where excess charges start.
- **Venue Organizer & Public:** Show `location`, `max_guests`, `fixed_price_pesos`, `included_minutes`, `overtime_rate_minor`, `setup_minutes`, `cleanup_minutes`, and ordered `house_rules` (`title` + `rule` add/edit/reorder/remove list).

## Code Style

Reuse existing `@event-management/ui` controls, tokens, and `FormField` wrappers (follow `context-factory/areas/frontend/SKILL.md` and `context-factory/areas/packages/SKILL.md` reuse audit before adding components). Display `_minor` amounts in PHP pesos using `centavosToPesos` and convert form input back to integer centavos before submit.

```tsx
// Example inclusion row discrimination in Package Studio
type InclusionDraft =
  | { type: "service"; serviceId: string; pax: string; minutes: string }
  | { type: "item"; name: string; quantity: string; unit: InclusionUnit }
  | { type: "note"; text: string };
```

## Testing Strategy

**Checkpoint B — Flows, Quotes & Search (grouped, minimal):**
Follow `/home/zxero/.codex/testing.md`.
- Run `pnpm --filter @event-management/web test:catalog` updated for structured editor/SSR output (remove canvas-editor assertions when canvas is replaced).
- In one Playwright headless Chromium (`--workers=1`) journey covering catalog pages: organizer creates/edits a Venue (with buffers + house rules), a `base_excess` Service (with dual pax + minutes limits), and a Package (linking the Venue and Service + plain item + note + exclusions + thumbnail photo), reloads to confirm persistence, then opens the public Service, Venue, and Package pages and verifies structured rendering and that a `custom` package returns unavailable/hidden publicly.
- Use Computer Use / Browser Use visual inspection on desktop and mobile viewports for the updated Organizer and Public pages (checking clipping, spacing, focus states, and mockup alignment).

## Boundaries

- **Always:** Perform the frontend/packages reuse audit before writing new UI components. Preserve uploaded thumbnails, non-canvas galleries, and media references. Offer rate-only pricing and require own package settings when a service is rate-only. Enforce organizer scoping on linked venue and service pickers. Keep `custom` packages excluded from public routes.
- **Ask first:** Introducing new `@event-management/ui` packages/dependencies, changing public URL slug structures, or deviating from the approved mockups (`Classic-Debut-Public-Preview.html` for Package Public) without confirmation.
- **Never:** Re-introduce `react-grid-layout` or freeform widget editing, expose private/custom packages on public endpoints, or accept negative/floating centavo values from forms.

## Success Criteria

- Organizer Package, Service, and Venue editors persist all `catalog-data` fields and reload cleanly without drag-and-drop.
- Public Service and Venue pages match their mockups updated for fields, buffers, and house rules; Package Public renders structured inclusions (linked service names resolved from `services`), exclusions, and linked venue status.
- Invalid pricing inputs (e.g. a missing excess rate for an included amount, negative money) surface clear inline errors and block submit.
- Uploaded thumbnails and media remain intact after editing and saving.
- Visual QA passes on desktop and mobile viewports with no clipped controls or horizontal overflow.

## Out of Scope (Deferred)

- **Gallery/media redesign beyond preserving existing thumbnails & uploads** — Keep existing upload/thumbnail flows working; full DAM redesign is out of scope.
- **Drag-and-drop file deletion & legacy package removal** — Owned by [SPEC-canvas-cleanup.md](SPEC-canvas-cleanup.md) after all readers migrate.

## Open Questions

1. **Custom/private package editor:** Confirm whether `package_type = 'custom'` packages reuse the new Package Studio editor with a private badge and hidden public link.
2. **Standalone non-canvas media gallery:** Confirm whether uploaded photos/videos currently embedded inside legacy `canvas` widgets should migrate into a simple ordered gallery field/section on the structured detail pages so organizers don't lose non-thumbnail media on existing listings.
