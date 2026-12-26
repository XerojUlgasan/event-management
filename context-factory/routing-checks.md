# Guidance routing scenarios

For contributor-guidance changes, walk each affected row from [AGENTS.md](../AGENTS.md) through the [task router](README.md). Read the selected references to verify they give the procedure in the row.

Every row starts with [mandatory impact analysis](README.md#mandatory-impact-analysis). Check notification timing and the stop condition as well as the selected routes.

| Scenario | Expected route and completion boundary |
| --- | --- |
| Plan a change to a rule used by a form and separately by an AI tool | Investigate both paths and downstream readers before planning. Immediately tell the user about the tool and other effects. Show source, action and expected check for each path. Stay read-only for planning. |
| QA discovers an unclear effect on historical records after editing | Immediately explain the impact, stop and ask the user. Wait for their decision. Retain prior rows, update the map, repeat the pre-change check and verify both old and new records as agreed. |
| Delegate finds another consumer, or a review finds no proof for it | Relay the notice to the user immediately. Reconcile the unchanged consumer with the map and require evidence before claiming completion. |
| One-line change with no additional impact | Show the searched paths and evidence for the boundary. Check the single mapped target before edits and verify it afterward. |
| Explain package saving, no edits | API structure + frontend client layers. Explain actual request/service/query/result; no changes or invented generated client. |
| CSS-only adjustment, mock page, shared color | Frontend + packages → project structure + mandatory reuse → relevant styling/theme/UI references. Inspect exports/stories/tokens; complete reuse audit and rendered checks. |
| Organizer or platform workspace navigation | Frontend + packages → project structure, pages and application structure, and mandatory reuse. Walk links across documents and check direct record URLs, reload, and Back. Check authorization in the corresponding API. |
| Shared component or registry/shadcn addition | Frontend + packages → reuse + components/Storybook + shadcn when installing. Inspect configured destinations/dependencies; verify consuming views and stories. |
| Authentication/session permission change | API → auth/sessions + verification. Add frontend auth for affected browser flows. Trace middleware and scope and exercise allowed and denied requests. |
| Message field/file/collection limit | Contracts → shared limits + API type sync; API schema/body caps and relevant frontend hints. Follow authoritative constant and behavior checks; every UI edit still requires reuse. |
| Booking status/schema/migration review | Review → API structure/database + affected contracts. Trace status writes through routes, middleware, persistence, and callers. Use QA for authorized isolated proof. |
| Narrow TypeScript bug | Owning area + Implement. Reproduce the bug and run a focused regression check. No unrelated framework work. |
| Suggest an AI folder structure, no edits | AI → structure/naming + standards. Trace the current files before proposing a new owner for a concrete responsibility. |
| Implement or review an AI tool, prompt, decision, or retrieval | AI → structure/naming + standards and the selected Implement or Review workflow. Use API guidance for server changes. Check tool registration, actor scope, and execution records at their source. Confirm expected access before expanding it. |
| Reuse the one-shot AI prompt | AI → one-shot prompt + its reference links → selected workflow and actual scope. Fill in audience, model arguments, server-bound scope, result/failures, persistence, and acceptance cases. The template does not grant new actions or live-call authorization. |
| Change account responsibility or scheduling permissions | API → auth/sessions + verification; add frontend for affected screens. Trace the existing role, membership, and record checks. Confirm intended access and test permission boundaries. |
| Seed one table | QA → seed-one-table + seed source; API → database. Follow the fixture ownership and constraints in source. Verify an insert-only rerun in a disposable DB with local R2. |
| Browser journey | QA → Playwright browser tests → test room fixtures. Check automatic discovery and the target website. Distinguish API login from browser sign-in and real-time delivery. Setup alone creates no test cases. |
| Write or change a DOM test | QA → DOM tests. Compare booleans or text, never elements. Run the affected file while editing and the full related script before pushing. |
| Repository guide edit | Task router → affected area or workflow → incoming references. Run both guidance checks and walk affected routing scenarios. |
| Prepare/open PR | Pull requests → requested base/complete diff → review + relevant checks. PR preparation does not authorize merge/deploy. |
| Create or remove a worktree, launch a container, or delegate a test run | Start at the [local workspace resources](workflows/qa/references/local-workspaces.md) route. Check the working checkout and active services, choose the smallest runtime, and record who owns cleanup. Use [test room fixtures](workflows/qa/references/accounts.md#test-rooms) for seeded Node acceptance. Verify shutdown and preserve persistent data before worktree removal. |
| Resume unfinished work | Compare the issue, PR, or handoff with current Git state and verification evidence. Select the guides for the remaining task. Preserve unfinished work and authorization limits. |

## Checks

For the impact procedure, run the example in the [router](README.md#mandatory-impact-analysis) through `pnpm check:impact --before` without results and `pnpm check:impact` with results. Check that omitting an unchanged consumer's result fails. These commands check the supplied records, not the completeness of discovery or actual chat delivery.

Run `pnpm check:guidance` for links/anchors, metadata, reachability, obsolete paths, and required routing edges. Run `pnpm test:guidance` for valid and deliberately broken fixtures. Neither executes application behavior or guarantees future compliance. For relocated QA helpers, check syntax and `--help` without authenticating or opening a DB connection.
