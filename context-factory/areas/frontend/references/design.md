# Clemora frontend design

**Important: every UI change follows the [mandatory package reuse workflow](../../packages/references/reuse.md#required-workflow-for-every-ui-change).** Load the frontend and packages skills and the required project structure and reuse references before editing, including for CSS-only, page-only, and mock UI changes.

Use the [web design reference](../../../../apps/web/DESIGN.md) to find the affected layout and styles. Inspect [theme tokens](../../../../packages/theme/src/theme.css), [shared UI exports](../../../../packages/ui/src/index.ts), and the touched screen. Preserve token consumers and supplied logo proportions.

- Reuse existing presentation components from `@event-management/ui` and tokens from `@event-management/theme/theme.css`. Page-specific styles remain in `apps/web/src/styles/`; shared component classes remain in `packages/ui/src/styles.css`.
- Keep business decisions, fetching, authentication, and app navigation in `apps/web`. The current component library uses atomic layers and CSS classes. A design-skill suggestion does not establish a shadcn migration or a new token system.
- Follow existing assets and font loading in `apps/web/public/` and app styles. For a UI/UX design request, use the [designer skill](../../../../.agents/skills/designer/SKILL.md) to select the relevant design guidance and apply it within the approved direction.
- Build complete loading, empty, error, and success states. Use semantic elements, accessible names, keyboard focus, responsive layouts, and restrained motion consistent with the affected screen.
- Verify public and workspace consumers when shared UI changes. For catalog work, check the shared full-page preview, compact admin card, and editor modes separately. See [styling and verification](styling-and-verification.md) for the current layout details.

Load the full [frontend](../SKILL.md) and [packages](../../packages/SKILL.md) guidance for every UI change and complete the [reuse audit](../../packages/references/reuse.md#completion-audit) before delivery. Render affected states in the browser or Storybook; builds alone do not verify layout or interaction. Check that UI text reflects verified permissions and persistence.
