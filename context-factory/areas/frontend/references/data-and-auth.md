# Client data and authentication

Use [client layers](client-layers.md) for request placement and [API and type synchronization](../../contracts/references/api-type-sync.md) for payload changes.

- Trace session restoration, revalidation, and request failures through [AuthProvider](../../../../apps/web/src/lib/auth/AuthProvider.tsx), [session requests](../../../../apps/web/src/lib/data/auth/session.ts), and the [API auth guide](../../api/references/auth-and-sessions.md). Test sign-in, expired sessions, temporary failures, and return navigation when affected.
- For workspace setup, trace [OrganizerSetup](../../../../apps/web/src/components/workspaces/organizer/settings/OrganizerSetup.tsx) through the [onboarding client](../../../../apps/web/src/lib/data/salikha/onboarding.ts) and [onboarding routes](../../../../apps/api/src/controllers/organizer-onboarding/index.ts). Confirm persistence through the API or a reload. Check demo paths separately.
- For role-based views, compare the session profile and selected workspace with the server's role, membership, and record checks. Exercise a direct URL and verify denied requests through the API.
- For credentialed requests, inspect the local same-origin proxy in [Astro config](../../../../apps/web/astro.config.mjs), the environment examples, and the active target before changing origins or testing browser authentication.
