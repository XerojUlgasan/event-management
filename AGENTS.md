# Repository guidance

Start with the [task router](context-factory/README.md). Read the area and workflow guides that match the task. Recheck the route when scope changes.

## Mandatory impact analysis

These rules apply to every agent, including delegated and returning agents, even for a one-line change.

1. **Investigate before planning or editing.** Follow the [impact analysis](context-factory/README.md#mandatory-impact-analysis) first. Trace direct callers, indirect effects and separate implementations of the same behavior. Show the user the impact map before proposing a plan, assigning changes or writing files.
2. **Notify the user immediately** whenever another area is affected or may be affected, even during review or testing. Name the area, evidence, consequence and proposed action in chat before proceeding. Never defer notice to the final report.
3. **If unsure, stop, ask the user and wait.** Do not decide scope, behavior or permissions for them. Notification alone never authorizes extra work.
4. **Verify every mapped area.** For edits, run `pnpm check:impact --before` before planning or writing and `pnpm check:impact` against the final evidence. No completion claim with a missing area, unresolved decision, failed check or unverified effect.

## Standing rules

1. Establish the requested outcome and authorization. Planning, investigation, and review stay read-only unless changes are authorized. Continue only within confirmed scope.
2. Inspect the branch, revision, working-tree changes, relevant source, callers, configuration, contracts, and tests before editing. Preserve unrelated work. Use current source and tests to establish implemented behavior and confirm runtime claims against the relevant environment.
3. Understand ownership and constraints, make the scoped change, then verify it with a check that could expose the relevant mistake. Keep contracts and callers coherent. Use `pnpm` and inspect actual package scripts before running commands.
4. Check documentation impact at startup and completion. Follow affected links and incoming mentions. Keep contributor guidance focused on where to work, how to make changes, and how to verify them. Use workspace package scripts and environment examples for commands and configuration.
5. Keep credentials, runtime tokens, private fixture data, and values from `.env`, `.secrets/`, or databases out of chat and committed artifacts. Use `.env.example` for documented variable names. Shared data, migrations, resets, and running services require the task's authorization; inspect test side effects first.
6. Delegate only when requested by the user or applicable guidance. Bound helpers' paths, side effects, and evidence; isolate writers and serialize shared Git/browser operations. The lead inspects and integrates results. Self-review is not independent review.
7. Before delivery, audit the requested outcome, selected guidance, final diff, and evidence. Distinguish source, types, tests, API, database, browser, and provider proof. Report skipped checks and remaining limits.

## Local workspaces and services

- Before creating a worktree, starting a service, or assigning either to an agent, read [local workspace resources](context-factory/workflows/qa/references/local-workspaces.md). Record the checkout, owner, required services, what you can reuse, and how the run will stop. Pass these details to every delegated tester.
- Keep the primary checkout read-only unless the user explicitly asks to change it. For edits and PRs, use the task's assigned worktree and branch or create a dedicated worktree on its own branch. Use `.room/<task>` for manually created worktrees. Edit, test, commit, and push from that worktree as authorized. Changing local or remote `main` requires explicit user authorization.
- **Required room attachment.** When creating or working in a room, attach the active conversation to that room's exact worktree. In T3 Code, create new rooms through the conversation's workspace controls. Verify the attachment before working in the room. Switch only the active conversation's workspace and preserve other conversations' workspaces and the machine's default checkout.
- When working in a `.room` worktree, put `**Room** .room/<name>` directly below the `**Skills**` line in every user-facing message, including the first update and final reply. Use the actual worktree path and update it when switching rooms.
- Give each independent writer one checkout. Testers use the assigned checkout and its compatible runtime. Start only the services the acceptance case requires and default to one active application test stack.
- Stop task-owned services and tunnels on success, failure, or cancellation. Verify shutdown before removing a checkout. Preserve saved work, persistent data, and shared resources. Keep a preview open only when requested, with the exact stop procedure in the handoff.

## Required routes

- **Browser testing:** agents MUST follow [QA](context-factory/workflows/qa/SKILL.md#playwright-browser-tests) before planning, delegating, writing, running, or accepting these checks. Use Playwright for functional browser tests and Computer Use or Browser Use for visual inspection, screenshots, and video.
- **Every UI change**, including CSS, page-only, and mock work: read [frontend](context-factory/areas/frontend/SKILL.md), [packages](context-factory/areas/packages/SKILL.md), and their mandatory structure/reuse references. Inspect relevant current exports, components, stories, styles, tokens, and contracts before choosing an implementation; complete the reuse audit.
- **Roles, permissions, or behavior:** trace the affected entry point, authorization, contracts, and tests. Confirm expected changes against the task and approved decisions. Ask when unresolved rules affect access or commitments.
- **Continuation:** confirm the checkout, changes, and verification against the current issue, PR, or handoff. Carry forward unfinished work and its authorization limits.
- **Contributor-guidance edits:** review affected guides and incoming links, run `pnpm check:guidance` and `pnpm test:guidance`, and walk the [routing scenarios](context-factory/routing-checks.md). Checks establish navigation and routing structure, not future agent compliance.
