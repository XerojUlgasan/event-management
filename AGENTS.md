# SALIKHA repository guidance

Start with the [task router](context-factory/README.md). Read the matching area and workflow guides. Recheck the route when the scope changes.

## Mandatory impact analysis

Every agent, including delegates and returning agents, follows the [impact procedure](context-factory/README.md#mandatory-impact-analysis) before planning or editing, even for a one-line change. Show the user the map first. Follow its notification, stop, and verification rules throughout the task.

## Working rules

- Confirm the outcome, scope, and authority. Investigation, planning, and review are read-only until edits are authorized. Verify the checkout and preserve unrelated work.
- Use current code, contracts, and tests for behavior claims. Check the actual environment for runtime claims. Use `pnpm` and read the package script before running it.
- Keep credentials, tokens, and private data out of chat and committed files. Document variable names from `.env.example`. Inspect test side effects and confirm authority before touching shared data or services.
- Delegate only when requested or required by applicable guidance. Give each writer a checkout and each delegate a scope and evidence target. Serialize shared Git and browser operations. The lead verifies the integrated result.
- Review incoming documentation links and the final diff. Report what passed, failed, or remains unverified, with the kind of evidence each check provides.

## Local workspaces and services

- Keep the primary checkout read-only unless explicitly authorized. Use a dedicated branched worktree for edits and PRs. Use `.room/<task>` for manual worktrees. Changing local or remote `main` requires explicit authorization.
- Follow [workspace and service procedures](context-factory/workflows/qa/references/local-workspaces.md) before creating a worktree, using a service, or assigning either. Use the assigned checkout and only the services the task needs.
- In T3 Code, create rooms through the active conversation's workspace controls and verify attachment to the exact worktree. Change only the active conversation's workspace. For work in a `.room` worktree, show `**Room** .room/<name>` below the skills line in every update and the final reply.

## Required routes

- **Every UI change**, including CSS, page-only, and mock changes: follow [the UI route](context-factory/README.md#choose-the-affected-area).
- **Browser checks:** read [QA](context-factory/workflows/qa/SKILL.md#playwright-browser-tests) before planning, delegating, writing, running, or accepting them.
- **Contributor guidance:** follow the [routing scenarios and checks](context-factory/routing-checks.md).
