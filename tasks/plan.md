# Standardize SALIKHA sign-in

Source spec: tasks/sign-in-spec.md

Task list: [tasks/todo.md](todo.md)

## Outcome

Give the homepage dialog and full-page sign-in one set of destination rules, keep the same form, and preserve the page, storefront, or draft the user came from. Reuse the app's `AuthForm`, `AuthWorkspaceSelector`, and routing checks along with the existing visual primitives in `packages/ui`.

## Execution order

1. Standardize general sign-in.
2. Restore the protected page after sign-in.
3. Unify Starter sign-in routing.
4. Verify guest chat and draft continuation.

Each task is one increment. Accept the reviewed commit and verification evidence before starting the next task. Use the same dedicated integration worktree, a fresh Head Chief conversation for each increment, and the accumulated handoff from prior increments.

## Checkpoints

- After tasks 1–2, check direct links, expired sessions, and role-specific destinations on the verified local stack.
- After tasks 3–4, run the affected Playwright journeys, visually inspect the changed desktop and mobile states, and run `pnpm check` and `pnpm check:design`. Verify the final build and independent review against the integrated revision.

Follow [local workspace guidance](../context-factory/workflows/qa/references/local-workspaces.md) and [browser QA](../context-factory/workflows/qa/SKILL.md#playwright-browser-tests). Use task-owned fixtures and services where needed. Verify cleanup without disturbing shared services. Record any unavailable proof alongside the revision and target.
