# Ownership and exports

- `packages/ui` is the reusable React component library. Its `src/index.ts` is the public component export surface; `package.json` exposes that entry and `./styles.css`.
- App consumers import components from `@event-management/ui`. Follow the [reuse workflow](reuse.md#required-workflow-for-every-ui-change) for local or shared UI changes.
- Choose a [UI layer](../../../../packages/ui/README.md#layers) by the component's responsibility and reuse.
- Keep app routing, data fetching, auth state, business rules, and page-only content in `apps/web/`, following the [frontend structure contract](../../frontend/references/project-structure.md). Move UI into `packages/ui` when a reusable presentation need is established; update `src/index.ts` if it should be public.
- `packages/theme` exports `./theme.css` and owns the [shared color token layers](theme-and-verification.md#color-token-layers). Its `./tokens` export mirrors resolved semantic colors for consumers that cannot read CSS variables. Inspect the package exports and importing styles before changing token names.
- [Contract exports](../../../../packages/contracts/package.json) own shared domain types, schemas, limits, and helpers. Import from the declared subpaths. Keep display formatting in the app and validate HTTP or stored JSON at its boundary. Follow the [contracts guidance](../../contracts/SKILL.md) before changing a shared shape or limit.
- `packages/email` owns the shared email layout and message copy. Sending, database access, and data formatting belong to callers. Reuse `renderEmail` for new emails. Import resolved colors from `@event-management/theme/tokens` for inline email styles. The theme sync test checks these values against `theme.css`.
