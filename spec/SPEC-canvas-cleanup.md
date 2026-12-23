# Spec: Drag-and-Drop & Legacy Canvas Cleanup (`canvas-cleanup`) — V1

## Objective

Safely remove `react-grid-layout`, the drag-and-drop catalog editor, the widget palette, the legacy `CatalogCanvas` renderer, and `.ui-catalog-canvas` styles **only after** `catalog-pages`, `booking-intake`, `quotations`, and `catalog-search` have zero active reads of canvas layouts. Extract and preserve non-canvas media helpers and protect all uploaded media references from accidental deletion.

## Tech Stack

- Node.js, TypeScript (`6.0.3`), `pnpm@11.21.0`
- `@event-management/contracts`, `@event-management/ui`, `@event-management/web`, `@event-management/api`

## Commands

- Verify zero remaining canvas references:
  `rg -n "react-grid-layout|CatalogEditor|CatalogWidgetPalette|CatalogCanvas|canvasServiceIds|ui-catalog-canvas" apps packages`
- Verify non-canvas media imports resolve:
  `rg -n "mediaSchema|sampleCatalogPhotoPaths" apps packages`
- Full repo check & build (Checkpoint C):
  `pnpm check && pnpm build`
- Storybook build check (if `CatalogCanvas.stories.tsx` removed):
  `pnpm build:storybook`
- Media cleanup dry check / review: inspect `apps/api/src/db/cleanup-catalog-media.ts` before running any destructive cleanup command.

## Project Structure

### Files / Dependencies to Remove (after migration gates pass)

- `apps/web/package.json` (line 32) — remove `"react-grid-layout": "^2.2.2"` (and run `pnpm install` to update lockfile)
- `apps/web/src/components/catalog/CatalogEditor.tsx` — imports `react-grid-layout/legacy`, `react-grid-layout/core`, and `react-grid-layout/css/styles.css`
- `apps/web/src/components/catalog/CatalogWidgetPalette.tsx`
- `apps/web/src/lib/utils/catalog/canvas-validation.ts`
- `packages/ui/src/organisms/CatalogCanvas.tsx` and `packages/ui/src/organisms/CatalogCanvas.stories.tsx` (and export in `packages/ui/src/index.ts`)
- `packages/ui/src/styles.css` — `.ui-catalog-canvas` block (line 1458)
- `apps/web/src/styles/quotations/quotations.css` — remove `.ui-catalog-canvas` selector on line 163
- `apps/api/src/utils/catalog-canvas.ts` — once `canvasServiceIds`, `canvasMediaIds`, and `storedCanvasWidget` have zero callers (extract `catalogMediaUrl` if still used)
- `apps/api/src/services/catalog-canvas/read-catalog-sections.ts` — once `load-catalog-knowledge-source.ts` and all page/API readers migrate
- `packages/contracts/src/catalog-canvas.ts` — **only after extracting non-canvas exports below**
- Canvas-only tests: `apps/web/tests/catalog/canvas-validation.test.ts` (and canvas-only assertions inside `catalog-ssr.test.mjs`, `package-service-dom.test.mjs`, and `apps/api/tests/*` once replaced by Checkpoint A/B checks)

### Non-Canvas Exports & Media References to Extract and Preserve

| Export / Check | Current location | Active non-canvas consumers | Target location |
| --- | --- | --- | --- |
| `mediaSchema` | `packages/contracts/src/catalog-canvas.ts:63` | `apps/web/src/lib/services/catalog/use-thumbnail.ts` | New `packages/contracts/src/catalog-media.ts` (or `catalog.ts` export) |
| `sampleCatalogPhotoPaths` | `packages/contracts/src/catalog-canvas.ts:19` | `apps/api/scripts/build-edge.ts`, `apps/api/src/utils/sample-catalog-photos.ts`, `apps/web/src/components/workspaces/organizer/catalog/DemoOrganizerCatalog.tsx` | New `packages/contracts/src/catalog-media.ts` |
| `catalogMediaHasReference` | `apps/api/src/data/catalog-media/has-catalog-media-reference.ts` | Media cleanup & orphan protection | Update to keep checking `messages.shared_catalog`, `thumbnail_media_id` on `packages` / `services` / `venues`, `showcase_records.cover_media_id`, `media_assets.showcase_record_id`, and any non-canvas gallery column — **only drop `canvasContainsMedia` after verifying no unmigrated uploaded media exists only in `canvas`!** |

## Code Style

Keep extracted media schemas in `packages/contracts/src/catalog-media.ts` with zero layout/grid imports, exported via `packages/contracts/package.json` `"./catalog-media"`.

```ts
// Update apps/web/src/styles/quotations/quotations.css:163
.quotation-package-dialog > :is(.quotation-stack, details) {
  margin-block-start: 1rem;
}
```

## Testing Strategy

**Checkpoint C — Cleanup & Regression (grouped, minimal):**
Follow `/home/zxero/.codex/testing.md`.
- Confirm prerequisite gate: all five prior modules pass Checkpoints A and B before deleting any canvas file or dependency.
- Run grep audit proving zero active imports of `react-grid-layout`, `CatalogEditor`, `CatalogWidgetPalette`, `CatalogCanvas`, `canvasServiceIds`, or `.ui-catalog-canvas`.
- Run `pnpm check && pnpm build && pnpm build:storybook`.
- Confirm edge build (`pnpm build:edge`) still bundles `sampleCatalogPhotoPaths` cleanly.
- Run a read-only database audit checking whether any `media_assets` row is referenced **only** by legacy `canvas` JSONB before removing `canvasContainsMedia` from `has-catalog-media-reference.ts`.
- Run one smoke Playwright check verifying thumbnail upload/display, organizer catalog views, and quotation package dialog layout still render cleanly after removing `.ui-catalog-canvas` and `react-grid-layout`.

## Boundaries

- **Always:** Gate every deletion on zero remaining callers. Extract `mediaSchema` and `sampleCatalogPhotoPaths` before deleting `catalog-canvas.ts`. Protect all uploaded thumbnails, shared message attachments, showcase covers, and showcase galleries in `has-catalog-media-reference.ts`. Check `packages/contracts/package.json` exports when renaming/removing subpaths.
- **Ask first:** Dropping `packages.canvas`, `services.canvas`, or `venues.canvas` database columns or GIN indexes (`packages_canvas_idx`, `services_canvas_idx`, `venues_canvas_idx`), or running `pnpm --filter @event-management/api media:cleanup` against real storage.
- **Never:** Delete `packages/contracts/src/catalog-canvas.ts` while `use-thumbnail.ts`, `build-edge.ts`, `sample-catalog-photos.ts`, or `DemoOrganizerCatalog.tsx` still import it; orphan/delete uploaded `media_assets` rows still referenced in `messages`, thumbnails, or showcase records.

## Success Criteria

- `react-grid-layout` is removed from `apps/web/package.json` and the lockfile.
- Zero active references to `CatalogEditor`, `CatalogWidgetPalette`, `CatalogCanvas`, `canvasServiceIds`, or `.ui-catalog-canvas` remain in `apps/` or `packages/`.
- `mediaSchema` and `sampleCatalogPhotoPaths` resolve cleanly from their extracted module across web, API, and edge build.
- `has-catalog-media-reference.ts` continues protecting thumbnails, shared message attachments, showcase covers/galleries, and any remaining legacy-only media references.
- `pnpm check`, `pnpm build`, `pnpm build:edge`, and `pnpm build:storybook` all pass.

## Out of Scope (Deferred)

- **Physical SQL `DROP COLUMN canvas` migration** — Keep columns read-only/deprecated until a separate expand/contract migration confirms zero unmigrated media or rollback need.
- **Destructive R2/storage garbage collection run** — Requires explicit user authorization and dry-run audit first.

## Open Questions

1. **Unmigrated canvas-only media:** If any production/dev `media_assets` row is currently referenced only inside `packages.canvas`, `services.canvas`, or `venues.canvas` (not as a thumbnail, message attachment, or showcase asset), confirm whether to keep `canvasContainsMedia` in `has-catalog-media-reference.ts` until those assets are attached to a structured gallery or archived.
2. **Legacy SQL `canvas` columns:** Confirm whether the `canvas` JSONB columns and GIN indexes stay untouched during V1 for rollback safety, with column removal queued as a separate follow-up migration.
