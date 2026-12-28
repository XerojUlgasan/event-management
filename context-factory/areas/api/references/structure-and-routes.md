# API structure and routes

Inspect the affected route, service, data query, tests, and callers. Compare behavior with the authorized requirements and the running API's `/openapi.json`.

## Ownership

- `apps/api/src/index.ts` starts Node; `src/app.ts` builds the Hono app, configures request guards, injects the database, mounts `/v1`, and exposes OpenAPI. Check the Edge dispatcher when changing route registration; Node and Edge must mount the intended operation.
- `controllers/<domain>/index.ts` registers routes and middleware. Operation files define the OpenAPI route and handler; use `c.req.valid("json")` for validated JSON and keep declared responses aligned with actual bodies and statuses.
- `services/<domain>/` owns business rules and transactions; `data/<domain>/` owns focused Kysely queries taking a database client or transaction. A simple operation need not introduce unnecessary layers. `src/db/` owns shared connection and generated table types.
- Use kebab-case operation files, such as `create-package.ts`, with `createPackageRoute` and `createPackageRouteHandler` in the controller, `createPackageService` in services, and `createPackageData` in data when those layers are needed. Register domain routes in `controllers/<domain>/index.ts`. Shared request middleware lives in `src/middleware/`; transport caps belong to `src/constants/http.ts`, while shared domain limits belong to contracts.

## Environment configuration

[`src/env.ts`](../../../../apps/api/src/env.ts) exports `config` and captures raw environment values for Node, Edge, Prisma, and seeds. Runtime entry points must populate the environment before this module loads. Consumers handle parsing and defaults for the settings they use. Optional Firebase and Storage settings are checked when used. Node entry points load dotenv. Supabase injects the Edge environment, and the Edge build replaces `dotenv/config` with an empty module. `pnpm check:env` checks direct environment reads in app source, excluding tests and generated bundles.

### Organizer subscription checkout

For billing changes, start with the [onboarding router](../../../../apps/api/src/controllers/organizer-onboarding/index.ts), [organizer operations router](../../../../apps/api/src/controllers/organizer-operations/index.ts), and [subscription tests](../../../../apps/api/tests/organizer-subscriptions.test.ts).

Apply the subscription migrations before deploying the Edge bundle. Configure `XENDIT_SECRET_KEY` and `XENDIT_WEBHOOK_SECRET` for the matching environment. On Supabase, the Xendit callback path is `/functions/v1/api/v1/webhooks/xendit`. Checkout returns use the configured HTTPS `WEB_ORIGIN`. [API environment example](../../../../apps/api/.env.example) · [Callback handler](../../../../apps/api/src/controllers/webhooks/index.ts)

### Notification emails

[createNotificationData](../../../../apps/api/src/data/notifications/create-notification.ts) saves the notification, its email record, and a `send_notification_email` job in the caller's transaction. It skips the shared queue lock on purpose, because a caller that owns a job row would deadlock with that job's heartbeat. Organizer emails go only to active managers, checked again before sending. Give each change its own source event ID, or the unique constraint drops the later one.

Subscription reminders have no triggering request. [sendSubscriptionRemindersService](../../../../apps/api/src/services/subscriptions/send-subscription-reminders.ts) sweeps `organizer_subscriptions` from the local worker every minute and, in production, from its own signed Edge worker every 15 minutes. That [schedule](../../../../apps/api/scripts/schedule-edge-workers.ts) has no job types, so unlike the email schedule it fires on an idle queue; the emails it queues are sent by the email schedule. Its source event ID is derived from the organizer, reminder kind and expiry date, so repeated runs add nothing. A renewal drops queued emails and hides the old reminders from the list and unread count.

For a new type, update the [notification contract](../../../../packages/contracts/src/notifications.ts), the database enum, the [bell](../../../../apps/web/src/components/notifications/NotificationBell.tsx), and [buildNotificationEmail](../../../../apps/api/src/services/notifications/build-notification-email.ts). Put `organizerId` in organizer payloads, because the bell filter and access rule depend on it. Deploy the web app before the API, because the bell rejects types it does not know.

Sending needs `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and `WEB_ORIGIN`. With a Resend key in `.env.functions`, the local worker sends real emails, including to demo accounts. Tests: [notification-emails.test.ts](../../../../apps/api/tests/notification-emails.test.ts)

## Route verification

Check middleware on both the registering router and the affected operation, including nested routes. Use the [auth and sessions guide](auth-and-sessions.md) for permissions and [API and type synchronization](../../contracts/references/api-type-sync.md) for browser-facing changes. Compare actual success and error responses with OpenAPI.
