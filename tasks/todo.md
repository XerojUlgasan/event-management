# Sign-in task list

## Task 1 — Standardize general sign-in

- [x] Implement and verify task 1.
- **Dependencies** — None.
- **Acceptance** — The homepage dialog and `/login` share the existing form and workspace choices. An eligible Customer opens My Events on either path. An eligible Organizer opens the picker. Verify existing role fallbacks and storefront-specific entries.
- **Verification** — Extend the closest existing route tests and exercise both entry points on the verified seeded stack with Playwright. Confirm each fixture's active role in the same session. Check dialog cancellation, keyboard focus, and desktop/mobile rendering.
- **Likely files** — `apps/web/src/components/auth/PublicAccountLink.tsx`, `apps/web/src/components/app/routes.ts`, and focused web tests.
- **Size** — Small to medium.

## Task 2 — Restore the protected page after sign-in

- [x] Implement and verify task 2.
- **Dependencies** — Task 1.
- **Acceptance** — Signed-out or expired sessions see the shared form and destination-specific instructions. Authorized Home, Messages, and organizer URLs resume with their available context. Destinations outside the user's access use the existing fallback.
- **Verification** — Check route behavior and exercise direct address entry, session expiry, and eligible and ineligible roles on the local stack. Cover a Messages link with a conversation query and a route with a fragment.
- **Likely files** — `apps/web/src/components/app/App.tsx`, `apps/web/src/components/app/routes.ts`, the existing auth presentation, and focused web tests.
- **Size** — Medium.

### Checkpoint after task 2

- [x] Verify direct links, expiry, and role-specific returns on the integrated revision.

## Task 3 — Unify Starter sign-in routing

- [x] Implement and verify task 3.
- **Dependencies** — Task 2.
- **Acceptance** — Signing in through the Starter dialog or its full-page link gives the same destination for new accounts, unfinished setup, and existing organizer billing. Organizer access and payment behavior stay as specified.
- **Verification** — Check the shared destination behavior and open the pricing CTA through both paths in Playwright with the corresponding fixture accounts. Verify the destination after authentication on the seeded stack.
- **Likely files** — `apps/web/src/components/public/site/StarterPlanLink.tsx`, the shared sign-in destination logic, and focused web tests.
- **Size** — Medium.

## Task 4 — Verify guest chat and draft continuation

- [x] Verify task 4 and fix any in-scope regression.
- **Dependencies** — Task 3.
- **Acceptance** — Guest chat resumes the correct thread and storefront. Failed or cancelled sign-in preserves unsent inquiry and booking drafts. Signing in does not send the inquiry by itself.
- **Verification** — Reuse the existing web coverage in `tests/messages/storefront-dashboard-e2e.test.ts` and the closest other suites under `apps/web/tests`. Exercise these cases through their real controls in Playwright, verify no unintended submission through the app's actual test API or records as applicable, and check visual behavior on desktop and mobile.
- **Likely files** — Existing guest chat, storefront inquiry, and booking draft tests. Change production code only for a demonstrated regression within this scope.
- **Size** — Medium.

### Final checkpoint

- [x] Verify affected Playwright journeys and visual states, `pnpm check`, `pnpm check:design`, and the build against the final revision. Verify independent review and cleanup.

Verified `c0c2704c` in the seeded `signinqa` Node room. Playwright confirmed the original guest thread and storefront, revoked guest access, and both drafts after failed sign-in, cancellation and retry. Neither draft produced a submission request or database record. The 27 earlier sign-in cases, desktop and mobile inspection, project checks, build and independent review are complete. The room is stopped and its volume preserved.

The checked-in guest test reached the correct thread, but its relative `/v1/me` check returned 503 without the Edge proxy. The same journey passed with the room's direct Node API for assertions and logout. Hosted providers were not tested.

Two pre-existing limits remain. On mobile, dismiss the error notification to reach the inquiry sign-in close button. After logout in another tab and a reload, successful sign-in on `?book=<slug>` starts a fresh booking and overwrites the draft. `?booking=resume` restores it.
