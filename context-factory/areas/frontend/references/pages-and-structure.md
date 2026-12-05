# Pages and application structure

Astro serves public pages and mounts the legacy React application for `/login` and its customer and admin workspace routes under `/app`. `/app/organizers` and `/app/platform` and their descendants are separate Astro documents. Their route files mount the organizer or platform island inside `layouts/SalikhaWorkspaceDocument.astro`. Inspect `apps/web/src/pages`, the Astro configuration, and `components/app/App.tsx` for current entry points.

Same-origin links between legacy React workspace routes use `lib/navigation/workspace-navigation.ts`. Use normal links across document boundaries. The Organizer mode link opens `/app/organizers` and each picker card opens the selected workspace by its stable ID. Authorized links to a specific workspace or record enter that workspace directly, subject to its setup requirement. `lib/navigation/salikha-routes.ts` owns SALIKHA document and record paths. Organizer bookings and messages can update the selected record within their own document. An explicit unavailable record URL shows an unavailable state. A bookings or messages URL without a record can use the screen default.

Page-specific composition and behavior belong in `apps/web`; shared presentation belongs in `@event-management/ui`. Follow [project structure](project-structure.md) and the [package reuse workflow](../../packages/references/reuse.md).

For a business journey, trace the actual page, data function, route, and persistence. The [business router](../../../business/README.md) describes intended responsibilities and the [product reference](../../../business/product.md#current-implementation) records current scope. A mock screen is not evidence of an implemented workflow.
