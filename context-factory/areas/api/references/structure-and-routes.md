# API structure and routes

Inspect the affected route, service, data query, tests, and callers for the current contract. See the [business rules](../../../business/README.md) for intended behavior and the [product reference](../../../business/product.md) for implementation status. Check `/openapi.json` and source for current HTTP behavior.

## Ownership

- `apps/api/src/index.ts` starts Node; `src/app.ts` builds the Hono app, configures request guards, injects the database, mounts `/v1`, and exposes OpenAPI. Check the Edge dispatcher when changing route registration; Node and Edge must mount the intended operation.
- `controllers/<domain>/index.ts` registers routes and middleware. Operation files define the OpenAPI route and handler; use `c.req.valid("json")` for validated JSON and keep declared responses aligned with actual bodies and statuses.
- `services/<domain>/` owns business rules and transactions; `data/<domain>/` owns focused Kysely queries taking a database client or transaction. A simple operation need not introduce unnecessary layers. `src/db/` owns shared connection and generated table types.
- Use kebab-case operation files, such as `create-package.ts`, with `createPackageRoute` and `createPackageRouteHandler` in the controller, `createPackageService` in services, and `createPackageData` in data when those layers are needed. Register domain routes in `controllers/<domain>/index.ts`. Shared request middleware lives in `src/middleware/`; transport caps belong to `src/constants/http.ts`, while shared domain limits belong to contracts.

## Environment configuration

[`src/env.ts`](../../../../apps/api/src/env.ts) exports `config` and captures raw environment values for Node, Edge, Prisma, and seeds. Runtime entry points must populate the environment before this module loads. Consumers handle parsing and defaults for the settings they use. Optional Firebase, Storage, and AI settings are checked when used. Node entry points load dotenv. Supabase injects the Edge environment, and the Edge build replaces `dotenv/config` with an empty module. `pnpm check:env` checks direct environment reads in app source, excluding tests and generated bundles.

### Organizer subscription checkout

First checkout and private business setup use `/v1/organizer-onboarding`. Status, renewal checkout, and payment attempts use `/v1/organizer-operations/subscription` and its subroutes for the selected workspace. The server prices Starter at PHP 499.50. Each verified capture grants one Manila calendar month from the later of capture and current expiry. Status reads can reconcile a delayed callback. [Onboarding routes](../../../../apps/api/src/controllers/organizer-onboarding/index.ts) · [Billing routes](../../../../apps/api/src/controllers/organizer-operations/index.ts)

Apply the subscription migrations before deploying the Edge bundle. Configure `XENDIT_SECRET_KEY` and `XENDIT_WEBHOOK_SECRET` for the matching environment. On Supabase, the Xendit callback path is `/functions/v1/api/v1/webhooks/xendit`. Checkout returns use the configured HTTPS `WEB_ORIGIN`. [API environment example](../../../../apps/api/.env.example) · [Callback handler](../../../../apps/api/src/controllers/webhooks/index.ts)

## Cross-domain safeguards

- Requested-day scheduling and event-day create/move/cancel routes are registered through the event-day router; quotation routes through the booking-request router. Check both the router and operation middleware before assuming ordinary booking-read access grants administrative access.
- Booking inquiry details use the catalog record referenced by `package_id`; a private proposal has its own owner. Signed-in conversations do not expire automatically; guest conversations expire after 24 hours without messages from either side. Conversation availability is derived from ownership and saved message activity; there is no stored closed state. Read the affected [business reference](../../../business/README.md) and current service before altering these flows.
- When changing a browser-facing route, follow [API and type synchronization](../../contracts/references/api-type-sync.md); inspect response and permission/error paths as well as OpenAPI.
