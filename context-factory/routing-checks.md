# Guidance routing scenarios

For contributor-guidance changes, walk each affected row from [AGENTS.md](../AGENTS.md) through the [task router](README.md). Read the selected references to verify they give the procedure in the row.

Every row starts with [mandatory impact analysis](README.md#mandatory-impact-analysis). Check notification timing and the stop condition as well as the selected routes.

| Scenario | Expected route and completion boundary |
| --- | --- |
| Plan a change to a rule used by a form and separately by an API endpoint | Investigate both paths and downstream readers before planning. Immediately tell the user about the endpoint and other effects. Show source, action and expected check for each path. Stay read-only for planning. |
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
| Change account responsibility or scheduling permissions | API → auth/sessions + verification; add frontend for affected screens. Trace the existing role, membership, and record checks. Confirm intended access and test permission boundaries. |
| Seed one table | QA → seed-one-table + seed source; API → database. Follow fixture ownership and constraints in source. On a disposable database, verify a same-date rerun and a month change. Check local R2 objects when media is affected. |
| Browser journey | QA → Playwright browser tests → test room fixtures. Check automatic discovery and the target website. Distinguish API login from browser sign-in and real-time delivery. Setup alone creates no test cases. |
| Write or change a DOM test | QA → DOM tests. Compare booleans or text, never elements. Run the affected file while editing and the full related script before pushing. |
| Repository guide edit | Task router → affected area or workflow → incoming references. Run both guidance checks and walk affected routing scenarios. |
| Prepare a PR without a linked issue | Pull requests → intended base and complete diff → review and mapped checks. Verify PR metadata when publication is authorized. Merge and deployment require their own authority. |
| Edit a branch or verify a fixed revision in a test room | [Local workspaces](workflows/qa/references/local-workspaces.md) → [fixture setup](workflows/qa/references/accounts.md#test-rooms) if needed. Attach a runtime to the assigned branch when testing edits. A fresh detached room verifies a fixed revision. Confirm cleanup and preserve data. |
| Choose an auth test | QA → API verification or frontend auth. Check both package scripts. The API auth suite starts the Firebase emulator. |
| Resume unfinished work | Compare the issue, PR, or handoff with current Git state and verification evidence. Select the guides for the remaining task. Preserve unfinished work and authorization limits. |

## Checks

For the impact procedure, run the example in the [router](README.md#mandatory-impact-analysis) through `pnpm check:impact --before` without results and `pnpm check:impact` with results. Check that omitting an unchanged consumer's result fails. These commands check the supplied records, not the completeness of discovery or actual chat delivery.

Run `pnpm check:guidance` for links/anchors, metadata, reachability, obsolete paths, and required routing edges. Run `pnpm test:guidance` for valid and deliberately broken fixtures. Neither executes application behavior or guarantees future compliance. For relocated QA helpers, check syntax and `--help` without authenticating or opening a DB connection.
