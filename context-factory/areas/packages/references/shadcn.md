# shadcn skill integration

The official [shadcn skill](../../../../.agents/skills/shadcn/SKILL.md) is installed for this project in `.agents/skills/shadcn/`, alongside the existing design skills. It supplies component composition rules, CLI references, theming, registry guidance, and design-system examples. The [packages skill](../SKILL.md) routes relevant work here; Clemora's [package reuse workflow](reuse.md) continues to own placement and verification.

## Current setup and prerequisites

Read the [UI exports](../../../../packages/ui/src/index.ts) and [manifest](../../../../packages/ui/package.json). Check for `components.json` in the target workspace before choosing a CLI operation. Installing the skill does not initialize project configuration.

Before implementing shadcn setup:

1. Inspect current app/UI manifests, aliases, exports, styles, theme tokens, stories, and consuming screens. Load the [frontend](../../frontend/SKILL.md) and [packages](../SKILL.md) guidance and their required references.
2. Establish the intended component destinations, public exports, primitive library, icon approach, and mapping to the existing theme. Keep reusable presentation in `packages/ui`, shared tokens in `packages/theme`, and app behavior in `apps/web`.
3. Configure `components.json` in the appropriate workspace locations as part of the authorized setup. Preview generated paths, imports, dependency changes, and CSS changes before applying registry additions.
4. Follow the package and frontend verification requirements after changes, including rendered component states and affected browser journeys.

Use `pnpm dlx shadcn@latest` in place of upstream `npx` examples. The skill's inline project-context command is an upstream example; locate the configured workspace first. Once configuration exists, use the appropriate command from the repository root:

```sh
pnpm dlx shadcn@latest info --json --cwd apps/web
pnpm dlx shadcn@latest info --json --cwd packages/ui
```

Inspect the matching local implementation before applying shadcn APIs: Clemora's current `Button`, `Select`, `Tabs`, `FormField`, and dialogs have different contracts. Apply new-app scaffolding and `add --all` recipes only when the requested work actually calls for a new app or all components. Skill installation alone does not authorize those operations or MCP configuration changes.

The bundled showcase coverage script assumes a flat UI folder and `/ui/<component>` imports. Clemora uses atomic folders and root package exports, so that script is not a coverage check for the current library. Existing Storybook remains the component reference.
