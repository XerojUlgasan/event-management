# @event-management/ui

Shared React presentation components. Import components through the [public entry point](src/index.ts) and load the shared stylesheet where needed.

```tsx
import { Button, Panel, PageHeader } from "@event-management/ui";
import "@event-management/ui/styles.css";
```

## Layers

- [Atoms](src/atoms) contain primitives, such as controls and icons.
- [Molecules](src/molecules) combine primitives into reusable controls or sections.
- [Organisms](src/organisms) contain larger sections, such as tables and dialogs.
- [Templates](src/templates) arrange shared layout regions.

Shared styles belong in [src/styles.css](src/styles.css). Shared tokens come from the [theme package](../theme/src/theme.css). App-specific layout, routing, data and business logic stay in `apps/web`. See the [UI composition guide](../../context-factory/areas/frontend/references/clemora-ui.md) for component contracts and examples.

## Storybook

Follow the [story authoring guide](STORYBOOK.md) and place each story beside its component.

```sh
pnpm storybook
pnpm build:storybook
```
