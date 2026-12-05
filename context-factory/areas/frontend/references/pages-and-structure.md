# Pages and application structure

Inspect [Astro routes](../../../../apps/web/src/pages/) and the [React entry](../../../../apps/web/src/components/app/App.tsx) to find the owner of the URL. The legacy workspace uses client navigation. Organizer and platform islands mount in separate Astro documents through [SalikhaWorkspaceDocument.astro](../../../../apps/web/src/layouts/SalikhaWorkspaceDocument.astro).

- Use [workspace-navigation.ts](../../../../apps/web/src/lib/navigation/workspace-navigation.ts) for same-document legacy routes. Use ordinary links across document boundaries and [salikha-routes.ts](../../../../apps/web/src/lib/navigation/salikha-routes.ts) for organizer and platform paths.
- Check direct URLs, reload, Back, and unavailable records when changing workspace or record navigation. For protected pages, trace the route, island, data function, and server authorization for the selected workspace or record.
- Keep page composition in the app and shared presentation in the UI package. Follow [project structure](project-structure.md) and the [package reuse workflow](../../packages/references/reuse.md).
