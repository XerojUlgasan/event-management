---
name: event-management-frontend
description: Work on SALIKHA Astro pages, React views, browser requests, client auth, or styles.
---

# Frontend

Read [project structure](references/project-structure.md) for `apps/web` placement and dependency boundaries. Inspect the touched screen and its callers before editing.

For every UI change, read [Packages](../packages/SKILL.md) and follow the [reuse workflow](../packages/references/reuse.md).

Load references for the affected work:

- Browser API calls, sequences, and helpers: [client layers](references/client-layers.md); for response or payload changes also read [API and type synchronization](../contracts/references/api-type-sync.md).
- Login, session restoration, or role-based UI: [client data and auth](references/data-and-auth.md) and [API auth](../api/references/auth-and-sessions.md).
- Public pages or workspace navigation: [pages and application structure](references/pages-and-structure.md).
- Visual design, styling, or catalog pages: [design](references/design.md) and [styling and verification](references/styling-and-verification.md).
- Selecting or extending shared controls: [Shared UI usage](references/clemora-ui.md).
- Mirrored form or upload constraints: [contracts](../contracts/SKILL.md).
