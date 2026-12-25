# Catalog redesign task list

Plan: [tasks/catalog-redesign/plan.md](plan.md) · Specs: `spec/capability-map.md` + `spec/SPEC-*.md`

> **Decision (December 25, 2026):** the canvas and the old service pricing are removed completely, with no backfill, fallback or legacy support. The system is not live and holds only test data. Migration `20261225010000_remove_catalog_canvas_and_legacy_pricing` drops the columns; reset existing test databases with `pnpm db:reset`. This replaces any statement below about keeping, backfilling or auditing legacy canvas and price data.

## Task 1 — Catalog schema migration (`catalog-data`)

- [ ] Implement and verify task 1.
- **Description** — Add the confirmed columns to `packages`, `services`, `venues`, and `event_days_services` in `apps/api/prisma/schema.prisma`, add the `ServicePricingMode` enum (`fixed | base_excess | rate`), write the forward migration with CHECK constraints and organizer-scoped FKs, and backfill `packages.contents` / service pricing fields from legacy `canvas` data.
- **Acceptance** — All schema-contract columns exist with correct types/nullability; `maximum_* >= included_*` CHECKs enforced; `venue_id` composite FK enforces same-organizer; `pricing_mode = 'rate'` rejected by active write paths; `event_days_services.requested_pax` positive-int nullable; backfill preserves existing canvas service links, IDs, slugs, ownership, and media FKs; `pnpm db:validate && pnpm db:generate && pnpm db:check` pass.
- **Verification** — `pnpm db:migrate` on the local/test DB, `pnpm db:check`, `pnpm --filter @event-management/api check`. DB read-back of migrated rows (Checkpoint A covers the grouped assertions).
- **Dependencies** — None. Resolve spec open questions 2 (venue_id delete behavior) and 3 (category constraint) before writing the migration.
- **Likely files** — `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/*`, `apps/api/src/db/types.ts`, `apps/api/src/db/seed/*`
- **Size** — Large (split migration + backfill SQL into two commits if needed)

## Task 2 — Shared catalog contracts (`catalog-data`)

- [ ] Implement and verify task 2.
- **Description** — Implement `calculateBaseExcessTotalMinor` and the `packages.contents` / `venues.house_rules` / inclusion-unit Zod schemas in `packages/contracts/src/catalog-service-terms.ts`; update `catalog.ts` DTOs and document centavo `*_minor` conventions.
- **Acceptance** — Helper returns `ok/totalMinor/extraPax/extraHours` or typed failure (`max_pax_exceeded | max_minutes_exceeded | missing_rate`) per spec table cases; `NULL` included = no excess, `NULL` max = no cap, shorter-than-included charges base only, both excesses can combine; `rate` mode rejected; schemas validate service inclusion `{service_id, pax?, minutes?}`, item `{name, quantity, unit}` with units `pax|hour|item|team|event`, and note/exclusion shapes.
- **Verification** — `pnpm --filter @event-management/contracts check` (or repo typecheck); assertions exercised inside the Checkpoint A grouped suite rather than a dedicated micro-test file.
- **Dependencies** — Task 1 (column names/types).
- **Likely files** — `packages/contracts/src/catalog-service-terms.ts`, `packages/contracts/src/catalog.ts`, `packages/contracts/src/money.ts`
- **Size** — Medium

## Task 3 — Catalog persistence & validation (`catalog-data`)

- [ ] Implement and verify task 3.
- **Description** — Update package/service/venue write services to persist and validate all new fields (same-organizer `service_id` and `venue_id` checks, dual-limit consistency, `rate` rejection), and update `apps/api/src/services/event-days/move-event-day.ts` to copy `requested_pax`.
- **Acceptance** — Writes reject cross-organizer links, `maximum < included`, missing excess rate when excess possible, negative/float centavos; service archive/delete checks active `packages.contents` references; `move-event-day` copies `requested_pax` without touching source-day confirmation evidence.
- **Verification** — `pnpm --filter @event-management/api check`; Checkpoint A grouped tests (`test:packages`, `test:event-days`) cover constraints and the reschedule copy.
- **Dependencies** — Tasks 1–2.
- **Likely files** — `apps/api/src/services/packages/*`, `apps/api/src/services/services/*`, `apps/api/src/services/venues/*`, `apps/api/src/services/event-days/move-event-day.ts`
- **Size** — Medium

### Checkpoint A — Data & Pricing

- [ ] `pnpm db:validate && pnpm db:generate && pnpm db:check` clean; `pnpm --filter @event-management/api check` clean
- [ ] `pnpm --filter @event-management/api test:packages` + `test:event-days` pass: migration/backfill preservation, DB constraints, dual-limit table cases, `requested_pax` copy — with DB read-back evidence per `/home/zxero/.codex/testing.md`
- [ ] Review with human before Phase 2

## Task 4 — Service & Venue catalog surfaces (`catalog-pages`)

- [ ] Implement and verify task 4.
- **Description** — Replace the canvas-based Service and Venue organizer editors and public pages with structured layouts per `Salikha-Service-Organizer/Public.html` and `Salikha-Venue-Organizer/Public.html`, updated for all dual-limit fields, provider/availability fields, venue buffers, and ordered house rules.
- **Acceptance** — Organizers can create/edit/persist every new service and venue field and reload cleanly; public pages render pricing-mode copy ("ends when whichever maximum is reached first"), included/excess terms, buffers, and house rules; invalid dual-limit input shows inline errors; no `react-grid-layout`/widget UI remains on these screens.
- **Verification** — `pnpm --filter @event-management/web check && pnpm --filter @event-management/web build`; visual inspection deferred to Checkpoint B's grouped Playwright journey.
- **Dependencies** — Task 3 (typed fields/contracts). Resolve catalog-pages open question on custom package handling if it affects shared editor chrome.
- **Likely files** — `apps/web/src/components/catalog/*` (Service editor/public), `apps/web/src/components/workspaces/organizer/catalog/VenueEditor.tsx`, `apps/web/src/components/public/site/OrganizerStorefront.tsx`, `apps/web/src/pages/*`
- **Size** — Large (split service vs venue into two commits)

## Task 5 — Package Studio & Package Public (`catalog-pages`)

- [ ] Implement and verify task 5.
- **Description** — Build the structured Package Studio editor (ordered inclusions: linked service with `pax`/`minutes`, item with `quantity`/`unit`, note; exclusions; `duration_minutes`, `default_down_payment_minor`, linked `venue_id` + `venue_is_optional`) and the Package Public page per `Classic-Debut-Public-Preview.html` (inclusions with resolved service names, exclusions, add-ons, venue details, pricing, inquiry CTA).
- **Acceptance** — All `packages.contents` shapes editable and persisted; linked service/venue pickers scoped to organizer; private `custom` packages editable by owner but never publicly rendered; public page matches mockup structure; thumbnails preserved.
- **Verification** — `pnpm --filter @event-management/web check && pnpm --filter @event-management/web build`; Checkpoint B journey covers persistence + public render + hidden custom package.
- **Dependencies** — Task 4 (shared editor patterns). Resolve open questions: canonical package editor mockup, custom-package editor reuse.
- **Likely files** — `apps/web/src/components/catalog/PackageEditor.tsx`, `PackageDetailsFields.tsx`, `PackageMediaSettings.tsx`, `CatalogDetailSurface.tsx`, `CatalogDetailPreview.tsx`, `PackagePreview.tsx`, `PublicCatalog.tsx`, `apps/web/src/pages/*`
- **Size** — Large

## Task 6 — Intake contracts & booking wizard (`booking-intake`)

- [ ] Implement and verify task 6.
- **Description** — Add `requestedPax` to `requestedDayServiceSchema` (`booking-draft.ts`) and `bookingDayServiceSchema` (`booking-requests.ts`); implement the shared `hasAtLeastOneSelection` + per-service limit validator; update `BookingWizardChoices.tsx` to allow package-only / venue-only / services-only / any mix, add per-service pax + duration inputs, and remove the `hours < included` floor.
- **Acceptance** — 0-of-3 selection blocked client-side; `requestedPax` optional positive int bounded by `maximum_pax`; duration bounded by `maximum_minutes`; shorter-than-included durations accepted; hard-cap errors name the exceeded limit; selections survive review/reload.
- **Verification** — `pnpm --filter @event-management/web check && pnpm --filter @event-management/api check`; Checkpoint B Playwright journey covers the four selection shapes + cap rejection.
- **Dependencies** — Tasks 1–3 (schema/contracts). Resolve open questions: wizard prefill defaults, decimal hours.
- **Likely files** — `packages/contracts/src/booking-draft.ts`, `packages/contracts/src/booking-requests.ts`, `apps/web/src/components/booking-requests/BookingWizard*.tsx`, `BookingOverview.tsx`, `BookingRequestDisplay.tsx`
- **Size** — Large

## Task 7 — API intake & organizer surfaces (`booking-intake`)

- [ ] Implement and verify task 7.
- **Description** — Apply the shared validator server-side across `booking-intake.ts`, `resolve-booking-draft.ts`, `submit-reviewed-booking-request.ts`, `booking-chat-messages.ts`, `inquiry-day-actions.ts`; update `InquiryDayEditor.tsx`, `InquiryInlinePlanning.tsx`, `InquiryPlanning.tsx`, `ReplacementSelections.tsx`, `manual-booking-days.ts`; switch `list-booking-event-days.ts` and `inquiries/catalog.ts` included-service lookup from `canvasServiceIds` to `packages.contents` (confirmed days keep `rule_snapshot`).
- **Acceptance** — Server rejects 0-of-3 and hard-cap violations identically to client; `requested_pax`/`requested_hours` preserved through draft save → review → submit → organizer edit → reschedule replacement; included-service labels resolve from `packages.contents`; confirmed-day snapshots unchanged.
- **Verification** — `pnpm --filter @event-management/api test:booking-requests && test:conversational-booking && test:day-change-requests && pnpm --filter @event-management/web test:booking` at Checkpoint B.
- **Dependencies** — Task 6.
- **Likely files** — `apps/api/src/data/booking-requests/*`, `apps/api/src/data/inquiries/catalog.ts`, `apps/api/src/services/booking-requests/*`, `apps/web/src/components/workspaces/organizer/operations/*`, `apps/web/src/components/booking-requests/manual-booking-days.ts`
- **Size** — Large

## Task 8 — Picker, AI search & knowledge indexing (`catalog-search`)

- [ ] Implement and verify task 8.
- **Description** — Remove `hourly_rate_pesos IS NOT NULL` from `list-public-services-page.ts` (exclude `rate`); update `search-public-catalog` contracts/SQL to `fixed | base_excess` with centavo bounds; replace `readCatalogSectionsService` in `load-catalog-knowledge-source.ts` with structured serialization of packages/services; update `catalog-knowledge-hash.ts`; include `requested_pax` in `get-my-booking-facts.ts`.
- **Acceptance** — Picker returns `fixed`/`base_excess` services with NULL legacy hourly rate; AI filters use `base_price_minor` centavos and reject `rate`; knowledge hash changes on any structured field edit; private/custom + archived items excluded everywhere; venues stay out of `catalog_knowledge` unless approved.
- **Verification** — `pnpm --filter @event-management/api check`; Checkpoint B runs `test:catalog-knowledge` + `test:organizer-assistant` grouped assertions.
- **Dependencies** — Task 3 (structured fields). Resolve open questions: `pricingType` enum transition, venue indexing.
- **Likely files** — `apps/api/src/data/services/list-public-services-page.ts`, `apps/api/src/services/ai/*`, `apps/api/src/data/ai/*`
- **Size** — Medium

## Task 9 — Quotations & pricing (`quotations`)

- [ ] Implement and verify task 9.
- **Description** — Replace `canvasServiceIds(pkg.canvas)` in `daily-quotation.ts` with `packages.contents` service IDs; price service lines via the shared dual-limit helper using `requested_pax ?? guest_count` and `requested_hours * 60`; extend `scopeRevision`/`pricingRevision` hashes; store breakdown in `day_snapshot`; optionally prefill `down_payment_minor` from `default_down_payment_minor`; keep `sent`/`superseded` snapshots immutable.
- **Acceptance** — Zero `pkg.canvas` reads in `daily-quotation.ts`; no double-charge of contents-included services; dual-limit totals and hard-cap rejections match `catalog-data`; stale drafts detected on contents/pricing/pax changes; legacy sent/confirmed quotes read back unchanged.
- **Verification** — `pnpm --filter @event-management/api test:quotations && test:booking-quotations && pnpm --filter @event-management/web test:proposal-status` at Checkpoint B.
- **Dependencies** — Tasks 2, 3, 7 (needs `requested_pax` flowing through intake). Resolve open questions: venue overtime auto-calc, breakdown storage location.
- **Likely files** — `apps/api/src/services/quotations/*`, `apps/api/src/data/quotations/find-quotation.ts`, `packages/contracts/src/quotations.ts`
- **Size** — Large

### Checkpoint B — Flows, Quotes & Search

- [ ] All grouped suites above pass against the test DB with read-back evidence
- [ ] One Playwright (`--workers=1`) journey passes: 4 selection shapes, shorter-than-included duration, hard-cap rejection, no double-charge, private package hidden, stale-draft + immutable-quote checks
- [ ] Visual QA on changed organizer/public pages (desktop + mobile) via Computer Use / Browser Use
- [ ] Review with human before Phase 6

## Task 10 — Extract non-canvas media helpers (`canvas-cleanup`)

- [ ] Implement and verify task 10.
- **Description** — Move `mediaSchema` and `sampleCatalogPhotoPaths` from `packages/contracts/src/catalog-canvas.ts` into new `packages/contracts/src/catalog-media.ts` (exported via `package.json` `"./catalog-media"`); update `use-thumbnail.ts`, `build-edge.ts`, `sample-catalog-photos.ts`, `DemoOrganizerCatalog.tsx`.
- **Acceptance** — All four consumers import from `catalog-media`; `pnpm build:edge` bundles cleanly; zero behavior change.
- **Verification** — `pnpm --filter @event-management/web check && pnpm --filter @event-management/api check && pnpm build:edge`.
- **Dependencies** — Checkpoint B complete (cleanup gate).
- **Likely files** — `packages/contracts/src/catalog-media.ts`, `packages/contracts/src/catalog-canvas.ts`, `packages/contracts/package.json`, the four consumer files
- **Size** — Small

## Task 11 — Remove drag-and-drop & canvas code (`canvas-cleanup`)

- [ ] Implement and verify task 11.
- **Description** — Delete `react-grid-layout` dep, `CatalogEditor.tsx`, `CatalogWidgetPalette.tsx`, `canvas-validation.ts`, `CatalogCanvas.tsx` + stories + export, `.ui-catalog-canvas` styles (incl. `quotations.css:163`), and dead canvas utils/services — only after grep audit shows zero callers; run `pnpm install` for lockfile.
- **Acceptance** — Grep audit returns zero active references to `react-grid-layout|CatalogEditor|CatalogWidgetPalette|CatalogCanvas|canvasServiceIds|ui-catalog-canvas`; `mediaSchema`/`sampleCatalogPhotoPaths` still resolve; `has-catalog-media-reference.ts` still protects thumbnails, shared attachments, showcase media (and canvas-only media if audit finds any); `pnpm check && pnpm build && pnpm build:storybook && pnpm lint` pass; smoke Playwright check on thumbnails/catalog/quotation dialog.
- **Verification** — Commands listed in `SPEC-canvas-cleanup.md`; read-only `media_assets` audit before any `canvasContainsMedia` change; destructive storage cleanup NOT run without explicit authorization.
- **Dependencies** — Task 10; all prior checkpoints green.
- **Likely files** — `apps/web/package.json`, `apps/web/src/components/catalog/*`, `packages/ui/src/organisms/CatalogCanvas*`, `packages/ui/src/{index.ts,styles.css}`, `apps/web/src/styles/quotations/quotations.css`, `apps/api/src/utils/catalog-canvas.ts`, `apps/api/src/services/catalog-canvas/*`, `packages/contracts/src/catalog-canvas.ts`, canvas-only tests
- **Size** — Medium

### Checkpoint C — Cleanup & Regression

- [ ] Grep audit clean; `pnpm check && pnpm build && pnpm build:edge && pnpm build:storybook && pnpm lint` pass
- [ ] Media reference audit reviewed; smoke Playwright journey passes
- [ ] Review with human; plan complete
