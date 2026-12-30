# API structure and routes

Inspect the affected route, service, data query, tests, and callers. Compare behavior with the authorized requirements and the running API's `/openapi.json`.

## Ownership

- `apps/api/src/index.ts` starts Node; `src/app.ts` builds the Hono app, configures request guards, injects the database, mounts `/v1`, and exposes OpenAPI. Check the Edge dispatcher when changing route registration; Node and Edge must mount the intended operation.
- `controllers/<domain>/index.ts` registers routes and middleware. Operation files define the OpenAPI route and handler; use `c.req.valid("json")` for validated JSON and keep declared responses aligned with actual bodies and statuses.
- `services/<domain>/` owns business rules and transactions; `data/<domain>/` owns focused Kysely queries taking a database client or transaction. A simple operation need not introduce unnecessary layers. `src/db/` owns shared connection and generated table types.
- Use kebab-case operation files, such as `create-package.ts`, with `createPackageRoute` and `createPackageRouteHandler` in the controller, `createPackageService` in services, and `createPackageData` in data when those layers are needed. Register domain routes in `controllers/<domain>/index.ts`. Shared request middleware lives in `src/middleware/`; transport caps belong to `src/constants/http.ts`, while shared domain limits belong to contracts.

## Environment configuration

[`src/env.ts`](../../../../apps/api/src/env.ts) exports `config` and captures raw environment values for Node, Edge, Prisma, and seeds. Runtime entry points must populate the environment before this module loads. Consumers handle parsing and defaults for the settings they use. Optional Firebase and Storage settings are checked when used. Node entry points load dotenv. Supabase injects the Edge environment, and the Edge build replaces `dotenv/config` with an empty module. `pnpm check:env` checks direct environment reads in app source, excluding tests and generated bundles.

### Cross-area changes

- **Subscription checkout:** trace the [onboarding](../../../../apps/api/src/controllers/organizer-onboarding/index.ts), [organizer](../../../../apps/api/src/controllers/organizer-operations/index.ts), and [Xendit callback](../../../../apps/api/src/controllers/webhooks/index.ts) routes. Use the [environment example](../../../../apps/api/.env.example) and [subscription tests](../../../../apps/api/tests/organizer-subscriptions.test.ts). For deployment, apply migrations first. Verify the Edge callback and HTTPS `WEB_ORIGIN` for the target.
- **Notification types:** align the [contract](../../../../packages/contracts/src/notifications.ts), database enum, [bell](../../../../apps/web/src/components/notifications/NotificationBell.tsx), and [email renderer](../../../../apps/api/src/services/notifications/build-notification-email.ts). Supply `organizerId` for organizer notifications. Deploy the web app first so the bell can read the new type. Follow [notification jobs](../../background-jobs/SKILL.md#notification-and-reminder-jobs) for delivery and reminders.

## Route verification

Check middleware on both the registering router and the affected operation, including nested routes. Use the [auth and sessions guide](auth-and-sessions.md) for permissions and [API and type synchronization](../../contracts/references/api-type-sync.md) for browser-facing changes. Compare actual success and error responses with OpenAPI.
