# SALIKHA sign-in consistency

Approved in the audit conversation on December 19, 2026. The user authorized tasks 1–4 and chose My Events as the homepage dialog's Customer destination.

## General sign-in

Both the homepage dialog and `/login` use the existing `AuthForm` and Customer/Organizer selector. For eligible accounts, Customer opens My Events (`/app/events`) and Organizer opens the workspace picker (`/app/organizers`). Preserve existing sign-in methods, registration, role checks, and role-specific fallback behavior.

## Return to a protected page

Reuse the same form and describe the destination the user is returning to. On sign-in, return to an allowed local destination, including Customer Home, a Messages thread, or an organizer page. Keep the query and fragment where available. Preserve role and membership checks and the existing fallback for destinations the account cannot open.

## Starter sign-in

Opening the signed-out Starter CTA in a dialog and following the same link to the full-page form should lead to the same result for the same account. Preserve the existing intent of the CTA for a first workspace, unfinished setup, or existing organizer billing. Preserve organizer access and payment behavior.

## Sign-in during another task

A guest returns to the intended conversation and keeps the storefront context. Storefront inquiry and booking drafts survive failed or cancelled sign-in. Signing in alone never submits an inquiry. Keep the original continuation and access checks.

## Scope

This is sign-in consistency and verification. The broader UI audit is a separate task. Work is integrated in the dedicated local branch. The plan does not authorize shared data changes, a production deployment, a push, or a merge to main.
