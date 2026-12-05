# Client data and authentication

Use [client layers](client-layers.md) for request placement and [API and type synchronization](../../contracts/references/api-type-sync.md) for payload changes. Trace affected data and permissions through current API schemas and consumers; the [product reference](../../../business/product.md#current-implementation) owns implementation status.

## Session lifecycle

`src/lib/auth/AuthProvider.tsx` restores the session via `/me`, revalidates on focus or visibility, and handles request `401`s. It distinguishes an expired session from invalid proof during account-method operations. A confirmed `401` clears the profile; other revalidation errors retain it and display a notice. Trace changes through `AuthPage.tsx`, `SignInMethods.tsx`, the API route, session, and return navigation; exercise failure as well as success paths.

The standalone organizer workspace and setup islands use the same provider and revalidate on focus even when signed out. If session verification fails temporarily, the user can retry or choose browser-local demo mode for the duration of the outage. Account-owned setup checks the current profile again before creating a workspace in browser storage.

The auth profile supplies the saved role and organizer memberships. The Customer / Organizer switch stores the preferred landing workspace per account in local storage. Protected requests still check the current role, membership, and record ownership on the server. Optional Firebase sign-in uses browser-side in-memory persistence. Keep API service-account credentials server-side.

Public Chat with us stores conversation history on the server and uses an HttpOnly guest cookie. Explicit `/login?guest=...` continuation retains only the nonsecret selected conversation ID. After sign-in with an account that can use the customer workspace, `App.tsx` waits for the authenticated claim before opening that exact Messages thread. Claim failure remains retryable while signed in. See [anonymous message policy](../../../business/messages.md#anonymous-inquiries-and-account-claim).

`pnpm dev` uses a same-origin `/v1` proxy for credentialed requests. Inspect `apps/web/astro.config.mjs`, environment examples, and the active target before changing origins or claiming browser authentication works.
