# Find the right guidance

Follow [AGENTS.md](../AGENTS.md). Select the rows that match the task and open references when their conditions apply. Use this directory for contributor procedures and source pointers. Trace current behavior in the affected code, contracts, and tests.

## Mandatory impact analysis

Start here for investigation, planning, implementation, review and resumed work. Apply the notification rule **throughout**, including during initial discovery. A plan, ticket or previous agent's summary is not proof of current behavior.

### Notify and resolve uncertainty

- **Immediately tell the user in chat** about each newly confirmed or suspected impact beyond the named target. Include unchanged consumers and out-of-scope effects. Say which area, what connects it to the request, what could change or break, and what you propose to do. Label suspected effects explicitly. Never rely on a tool log, PR or later summary as notice.
- If impact, expected behavior, scope, authorization or how to proceed is unclear, **stop, ask the user a specific question and wait for their answer**. Explain the options and consequences. No plan, edits, delegated work or default choice while waiting. Silence is not approval. Record the answer in the map and recheck affected rows before resuming.
- If the consequence and authority are clear, continue only the authorized work after notifying. Never silently expand scope. A delegate without user access must immediately alert the lead and pause. The lead must relay the notice to the user and return the confirmed boundary to the delegate.

### Investigate and show the map

1. Work read-only. Confirm the request, checkout, revision and local changes. Reuse earlier investigation only after checking its evidence against the current source, diff and scope. Fill gaps before recommending a change, drafting a plan or assigning implementation.
2. Trace the actual entry points and roles to the owner of the rule. Follow callers in both directions, including shared components, configuration, validation, permissions, contracts, storage and returned results. Read the relevant area guides below as each dependency appears.
3. Follow indirect effects to their destinations. Check readers of stored data, snapshots, generated clients, jobs, events, caches, notifications, exports and reports where applicable. Search beyond imports for other implementations using domain terms, labels, field names, routes, status values or formulas. Compare customer, organizer, admin and AI paths where present. Inspect matching tests and docs, including incoming links for guidance edits.
4. **Show the user the map before planning or editing.** Summarize the three searches below. Give one row per distinct workflow or area with its source (file and symbol or section), effect, intended action and check with expected outcome. Include the original target, unchanged consumers and plausible exclusions with reasons. If only one area is affected, explain why the other paths do not apply.
5. Keep the map across handoffs. Give authorized delegates the map, boundaries and notification rules. On new evidence, notify immediately, reopen the relevant routes, update the user-visible map and repeat the pre-change check before continuing. Preserve earlier rows and user decisions.

For example, a booking rule may also be implemented by an AI tool with no import from the form. Trace both paths. If an existing quotation stores a snapshot and its treatment is unclear, notify the user and ask whether historical totals must stay fixed. Wait before proposing or applying a change.

### Verify before completion

For repository edits, supply the map as JSON on standard input to `pnpm check:impact --before` before planning or writing. Reuse that map with results for `pnpm check:impact` before claiming completion. Use a here-document or private temporary input, never commit task reports or include secrets. Read-only work still requires the investigation, notices and map. Report source evidence and proposed checks without claiming execution.

```json
{
  "search": {
    "direct": "Followed form.ts submit to the name validator",
    "indirect": "Checked save and reload. Rejected input never reaches storage",
    "parallel": "Searched for name validation and found a separate import.ts validator"
  },
  "map": [
    { "area": "Form", "source": "form.ts / submit", "effect": "Reject empty names", "action": "change", "check": "Empty name blocks submit" },
    { "area": "Import", "source": "import.ts / validate", "effect": "Same rule enforced separately", "action": "verify", "notice": "Told user the importer validates names independently", "check": "Empty name rejects row" }
  ],
  "results": [
    { "area": "Form", "status": "passed", "evidence": "Form test blocked submit with an empty name" },
    { "area": "Import", "status": "passed", "evidence": "Import test rejected the empty-name row" }
  ]
}
```

- Record what you searched and found under `direct`, `indirect` and `parallel`, including negative findings. Put the requested target first. Every additional area needs a `notice` summarizing the actual user update and any decision. Use `change` for authorized edits, `verify` for an unchanged consumer, or `unaffected` for a demonstrated exclusion. Unresolved actions block both checks. Omit `results` for the first check.
- Compare the final diff, including new files, against the original map and all additions. Re-trace unchanged paths. Run checks that could expose the specific failure in each affected workflow. Add or extend regression coverage for changed shared behavior when authorized. For exclusions, verify the boundary in source. A build alone cannot prove behavior.
- Show the user each area's action, actual check, result (`passed`, `failed` or `unverified`) and evidence or blocker. Report failures and gaps as incomplete. Never drop a row to pass. The checker validates supplied records only. The agent must verify discovery, chat delivery, user decisions and the truth of the evidence.

## Choose the affected area

| Work | Required area |
| --- | --- |
| Background jobs, queue, workers, retries, or job types | [Background jobs](areas/background-jobs/SKILL.md) and [API](areas/api/SKILL.md) |
| HTTP routes, auth/sessions, API services, SQL, schema, migrations | [API](areas/api/SKILL.md); authentication/permission work also reads [auth/sessions](areas/api/references/auth-and-sessions.md) |
| AI agents, tools, prompts, model decisions, knowledge retrieval, or AI Gateway | [AI](areas/ai/SKILL.md); API integration also reads [API](areas/api/SKILL.md) |
| Astro pages, React views, client requests/auth, app CSS | [Frontend](areas/frontend/SKILL.md) |
| Any UI change; shared components, Storybook, tokens | [Packages](areas/packages/SKILL.md); UI changes also require [frontend](areas/frontend/SKILL.md) and [package reuse](areas/packages/references/reuse.md) |
| Shared DTOs, field/file/collection limits, API body caps | [Contracts](areas/contracts/SKILL.md), [API/type sync](areas/contracts/references/api-type-sync.md), and [limits](areas/contracts/references/shared-limits.md) as applicable |

## Choose the task

| Task | Workflow |
| --- | --- |
| Implement, refactor, fix a bug, change contracts, use TDD | [Implement](workflows/implement/SKILL.md) |
| Review a diff, branch, PR, or proposed design | [Review](workflows/review/SKILL.md) |
| Playwright browser tests, DOM tests, test accounts, authenticated API checks, SQL, single-table seeds, benchmarks | [QA](workflows/qa/SKILL.md) |
| Create or retire a worktree, run a local service, or delegate testing | [Local workspace resources](workflows/qa/references/local-workspaces.md) |
| Write an implementation, bug, spike, or Epic ticket | [Tickets](workflows/tickets/SKILL.md) |
| Prepare, split, stack, open, or land authorized PR work | [Pull requests](workflows/pull-requests/SKILL.md) |

For guidance changes, walk the [routing scenarios](routing-checks.md). Find executable helpers through their owning workflows.
