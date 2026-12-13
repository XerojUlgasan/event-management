# Find the right guidance

Follow [AGENTS.md](../AGENTS.md). Select the rows that match the task and open references when their conditions apply. Use this directory for contributor procedures and source pointers. Trace current behavior in the affected code, contracts, and tests.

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
| Playwright browser tests, CI readiness, test accounts, authenticated API checks, SQL, single-table seeds, benchmarks | [QA](workflows/qa/SKILL.md) |
| Create or retire a worktree, run a local service, or delegate testing | [Local workspace resources](workflows/qa/references/local-workspaces.md) |
| Write an implementation, bug, spike, or Epic ticket | [Tickets](workflows/tickets/SKILL.md) |
| Prepare, split, stack, open, or land authorized PR work | [Pull requests](workflows/pull-requests/SKILL.md) |

For guidance changes, walk the [routing scenarios](routing-checks.md). Find executable helpers through their owning workflows.
