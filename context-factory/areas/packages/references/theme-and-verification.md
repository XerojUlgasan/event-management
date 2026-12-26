# Theme, styles, and verification

- [Theme source](../../../../packages/theme/src/theme.css) declares Tailwind theme values and CSS custom properties. Trace alias consumers before changing a token. Shared branding components use [package assets](../../../../packages/ui/src/assets/). Preserve logo proportions.
- `packages/ui/src/styles.css` owns shared component classes. Page-specific styling belongs in `apps/web/src/styles/`. The web CSS imports both theme and UI styles; Storybook imports them through its preview setup.
- Run `pnpm --filter @event-management/ui check` for component TypeScript and `pnpm build:storybook` for a static Storybook build when shared UI changes. Verify a token change through the consuming web and Storybook builds. If the token is also in [tokens.ts](../../../../packages/theme/src/tokens.ts), update both files and run `pnpm --filter @event-management/theme test`, which fails when they differ.
- Inspect rendered component states in Storybook or the consuming page for visual changes. Check responsive and keyboard behavior where relevant; a type check is not a visual check.
