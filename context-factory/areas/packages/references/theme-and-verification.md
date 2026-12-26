# Theme, styles, and verification

## Color token layers

[Theme source](../../../../packages/theme/src/theme.css) owns the palette. Trace the consumers of a token before changing it.

1. **Primitives.** The `--neutral-*`, `--pine-*`, `--green-*`, `--red-*`, `--amber-*`, `--blue-*`, and `--chart-hue-*` scales hold the shared hex values. The fixed `--google-*` colors are reserved for Google Sign-In.
2. **Semantic tokens.** Shared roles include `--surface-*`, `--text-*`, `--border-*`, `--accent` and `--accent-*`, `--focus-ring`, `--status-*`, `--chart-*`, `--category-*`, `--overlay`, and `--shadow`. Components use semantic color tokens. `--accent` resolves to `--pine-800` (`#233e31`), the platform's single brand accent. The `--status-success-*` roles resolve to the green scale.
3. **Scoped overrides.** Scopes such as the catalog and schedule can re-point existing semantic tokens to shared theme values. Define hex colors in the primitive layer. The catalog follows the platform accent.

Aim for 60% stone surfaces, 30% charcoal text, and 10% pine accents. Verify WCAG AA for every text and background pairing. For example, pair `--surface-raised` with `--text-secondary` and reserve `--text-muted` for surfaces where it passes contrast.

## Styles and checks

- Shared branding components use [package assets](../../../../packages/ui/src/assets/). Preserve logo proportions.
- `packages/ui/src/styles.css` owns shared component classes. Page-specific styling belongs in `apps/web/src/styles/`. The web CSS imports both theme and UI styles; Storybook imports them through its preview setup.
- Run `pnpm --filter @event-management/ui check` for component TypeScript and `pnpm build:storybook` for a static Storybook build when shared UI changes. Verify a token change through the consuming web and Storybook builds. When a semantic value mirrored in [tokens.ts](../../../../packages/theme/src/tokens.ts) changes, update the mirror and run `pnpm --filter @event-management/theme test`. The [sync test](../../../../packages/theme/tests/tokens.test.mjs) resolves each mirrored value through the semantic token to its primitive.
- Inspect rendered component states in Storybook or the consuming page for visual changes. Check responsive and keyboard behavior where relevant; a type check is not a visual check.
