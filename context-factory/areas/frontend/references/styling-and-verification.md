# Styling and verification

Use theme tokens from `packages/theme/src/theme.css`, shared component styles from `packages/ui/src/styles.css`, and page styles under `apps/web/src/styles/`. CSS-only changes follow the [reuse workflow](../../packages/references/reuse.md). Preserve semantic controls, accessible names, keyboard behavior, and responsive states.

## Catalog canvas

Inspect the [shared UI exports](../../../../packages/ui/src/index.ts) for canvas and grid primitives and [CatalogContent](../../../../apps/web/src/components/catalog/CatalogContent.tsx) for app composition and media URLs. Check editor, preview, and public layouts. For grid changes, verify older sections, intentional gaps, narrow reading order, and pointer and keyboard movement. For affected widgets, exercise sanitized Markdown, uncropped media, resize handles, undo, and dialog focus restoration.

## Checks

Run `pnpm check:web-structure` for placement and import boundaries, the relevant web check/build and tests from `apps/web/package.json`, and `pnpm check:design` for its configured static design checks. Catalog SSR tests do not prove layout or native playback. Shared changes also require the [package checks](../../packages/references/theme-and-verification.md).

Inspect affected browser or Storybook states and consumers at relevant viewports when available. Builds and static checks do not prove interaction, responsive layout, or login. Complete the [reuse audit](../../packages/references/reuse.md#completion-audit) and report missing evidence.
