# SALIKHA frontend design

Follow the [UI reuse workflow](../../packages/references/reuse.md).

Use the [web design reference](../../../../apps/web/DESIGN.md) to find the affected layout and styles. Inspect [theme tokens](../../../../packages/theme/src/theme.css), [shared UI exports](../../../../packages/ui/src/index.ts), and the touched screen. Preserve token consumers and supplied logo proportions.

- Use the existing component library and theme. See [package ownership](../../packages/references/ownership-and-exports.md) for placement and [shadcn integration](../../packages/references/shadcn.md) for registry work.
- Follow existing assets and font loading in `apps/web/public/` and app styles. For a UI/UX design request, use the [designer skill](../../../../.agents/skills/designer/SKILL.md) to select the relevant design guidance and apply it within the approved direction.
- Build complete loading, empty, error, and success states. Use semantic elements, accessible names, keyboard focus, responsive layouts, and restrained motion consistent with the affected screen.
- Verify public and workspace consumers when shared UI changes. For catalog work, check the shared full-page preview, compact admin card, and editor modes separately. See [styling and verification](styling-and-verification.md) for the current layout details.

Check that UI text reflects verified permissions and persistence. Follow [styling and verification](styling-and-verification.md) for rendered evidence.
