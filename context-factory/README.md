# Find the right guidance

Follow [AGENTS.md](../AGENTS.md). Use this directory for contributor procedures and source pointers. Select the affected areas and task workflow below, then read the references they require.

## Mandatory impact analysis

Use this procedure for investigation, planning, implementation, review, and resumed work.

1. **Start read-only.** Confirm the goal, authorization, checkout, revision, and local changes. Recheck any earlier findings against current source and scope.
2. **Trace three paths.** Follow direct callers from the user's entry point through validation, permissions, storage, and the result. Follow indirect consumers such as jobs, events, snapshots, generated clients, and docs. Search for parallel implementations using domain terms, routes, fields, and status values. Check affected roles, tests, and incoming guidance links.
3. **Notify as you find impacts.** Immediately tell the user in chat about each confirmed or suspected impact beyond the target, including unchanged consumers and out-of-scope effects. Give the area, evidence, consequence, and proposed action. Label suspicions. A delegate alerts the lead and pauses until the lead relays the notice and confirms the scope.
4. **Resolve material uncertainty before proceeding.** If impact, expected behavior, scope, authorization, or how to proceed is unclear, ask a specific question and wait. Explain the options and consequences. Record the answer and recheck the affected rows. Silence grants no approval.
5. **Show the map before planning, assigning changes, or editing.** Summarize the three searches and give one row per affected workflow, including unchanged consumers and plausible exclusions. Use the requested target first. Include the source and symbol or section, effect, action, and expected check. For a single-area change, explain the exclusions. Carry the map and notices through handoffs.

### Check the map and results

For edits, send the JSON map to `pnpm check:impact --before` on standard input before planning or writing. Omit `results` at this stage. Use a here-document or private temporary input and keep secrets and task reports out of Git. Read-only work still requires the investigation, notices, and map.

```json
{
  "search": {
    "direct": "Traced form.ts submit to name validation",
    "indirect": "Checked save and reload. Invalid input never reaches storage",
    "parallel": "Found a separate name validator in import.ts"
  },
  "map": [
    { "area": "Form", "source": "form.ts / submit", "effect": "Reject empty names", "action": "change", "check": "Empty name blocks submit" },
    { "area": "Import", "source": "import.ts / validate", "effect": "Validates names separately", "action": "verify", "notice": "Told the user the importer has its own validator", "check": "Empty name rejects row" }
  ],
  "results": [
    { "area": "Form", "status": "passed", "evidence": "Form test blocked the submit" },
    { "area": "Import", "status": "passed", "evidence": "Import test rejected the row" }
  ]
}
```

Use `change` for authorized edits, `verify` for unchanged consumers, and `unaffected` for source-backed exclusions. Every additional row needs a `notice` with the actual user update and any decision.

When evidence changes, notify the user, update the map, and rerun the pre-change check before continuing. Keep prior rows and decisions. At delivery, compare the whole diff with the map, re-trace unchanged paths, and check each row. Report the actual result and evidence or blocker. Use `pnpm check:impact` with the final results before claiming completion. The checker validates records. The agent verifies discovery, notices, decisions, and evidence.

## Choose the affected area

| Work | Required area |
| --- | --- |
| Queues, workers, retries, job types | [Background jobs](areas/background-jobs/SKILL.md) and [API](areas/api/SKILL.md) |
| HTTP routes, services, SQL, migrations, permissions | [API](areas/api/SKILL.md). For auth or permissions, also read [auth and sessions](areas/api/references/auth-and-sessions.md). |
| Astro routes, browser requests, client auth | [Frontend](areas/frontend/SKILL.md) |
| Every UI change, including CSS, page-only and mock work, shared UI, Storybook, and tokens | [Frontend](areas/frontend/SKILL.md), [Packages](areas/packages/SKILL.md), and [reuse workflow](areas/packages/references/reuse.md) |
| Shared DTOs, validation limits, body caps | [Contracts](areas/contracts/SKILL.md), [API/type sync](areas/contracts/references/api-type-sync.md), and [shared limits](areas/contracts/references/shared-limits.md) as applicable |

## Choose the task

| Task | Workflow |
| --- | --- |
| Implement, debug, refactor, change contracts | [Implement](workflows/implement/SKILL.md) |
| Review a diff, branch, PR, or design | [Review](workflows/review/SKILL.md) |
| Browser or DOM tests, API sessions, SQL, seeds, benchmarks | [QA](workflows/qa/SKILL.md) |
| Create or retire a worktree, use a service, delegate testing | [Local workspaces](workflows/qa/references/local-workspaces.md) |
| Draft an implementation, bug, spike, or Epic ticket | [Tickets](workflows/tickets/SKILL.md) |
| Prepare, stack, publish, or land authorized PR work | [Pull requests](workflows/pull-requests/SKILL.md) |
| Edit contributor guidance | [Routing scenarios and checks](routing-checks.md) |

When resuming, compare the current checkout, relevant issue or PR, and evidence with the handoff. Carry forward unfinished checks and the original authorization limits.
