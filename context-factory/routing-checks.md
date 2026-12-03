# Guidance routing scenarios

For contributor-guidance changes, walk each affected row from root AGENTS.md through the task router. Inspect target content, not only link existence. Automated checks validate structural routes; this table records semantic expectations. A route selects applicable references, not every linked document.

| Scenario | Expected route and completion boundary |
| --- | --- |
| Explain package saving, no edits | API structure + frontend client layers. Explain actual request/service/query/result; no changes or invented generated client. |
| CSS-only adjustment, mock page, shared color | Frontend + packages → project structure + mandatory reuse → relevant styling/theme/UI references. Inspect exports/stories/tokens; complete reuse audit and rendered checks. |
| Organizer or platform workspace navigation | Frontend + packages → project structure, pages and application structure, and mandatory reuse → implementation and matching identity or messages rules. Walk legacy-to-document links and check direct record URLs, reload, and Back. Check account authorization in the API. |
| Shared component or registry/shadcn addition | Frontend + packages → reuse + components/Storybook + shadcn when installing. Inspect configured destinations/dependencies; verify consuming views and stories. |
| Authentication/session permission change | API → auth/sessions + verification; matching identity/business rules. Add frontend auth only for affected browser flow. Check authorization at API boundary. |
| Message field/file/collection limit | Contracts → shared limits + API type sync; API schema/body caps and relevant frontend hints. Follow authoritative constant and behavior checks; every UI edit still requires reuse. |
| Booking status/schema/migration review | Review → API structure/database + matching booking rules + affected contracts; QA for authorized isolated proof. Stay read-only; accepted inquiry is not reserved/confirmed. |
| Narrow TypeScript bug | Owning area + Implement. Reproduce the bug and run a focused regression check. No unrelated framework work. |
| Suggest an AI folder structure, no edits | AI structure/naming + standards + current API owners; current walkthrough explains implemented composition; describe additional owners only for a concrete need without creating scaffolding or granting actions. |
| Implement or review an AI tool, prompt, decision, or retrieval | AI → structure/naming + standards; current walkthrough when examining registration or file composition; selected Implement/Review workflow + API and matching business rules. Bind actor scope in code; preserve execution-record lifecycle and distinguish public retrieval from admin visibility; new actions require defined ownership and lifecycle. |
| Reuse the one-shot AI prompt | AI → one-shot prompt + its reference links → selected workflow and actual scope. Fill in audience, model arguments, server-bound scope, result/failures, persistence, and acceptance cases. The template does not grant new actions or live-call authorization. |
| Change account responsibility or scheduling permissions | Business → identity + event days → affected API/frontend. Verify saved account roles, organizer memberships, and scoped record permissions. |
| Seed one table | QA → seed-one-table + seed source; API database + affected business rules. Extend the SALIKHA fixture with stable IDs and valid parents/state. Verify an insert-only rerun in a disposable DB with local R2. |
| Repository guide edit | Task router → affected area or workflow → incoming references. Run both guidance checks and walk affected routing scenarios. |
| Prepare/open PR | Pull requests → requested base/complete diff → review + relevant checks. PR preparation does not authorize merge/deploy. |
| Create, test in, or remove a worktree | Inspect `pnpm room` and the room runner before choosing a task name and revision. See [test room fixtures](workflows/qa/references/accounts.md#test-rooms) for local R2 and private room overrides. Require isolated ports, browser host, containers, database and Storage prefix. Deploy, run the SALIKHA seed and check readiness before delivery. Preserve existing data on restart; stop the owned stack before safe Git removal. |
| Resume unfinished work | Runs index → newest relevant topic/checkout → predecessor and verification evidence. Confirm current Git/source; preserve outstanding work and original authorization. |

## Checks

Run `pnpm check:guidance` for links/anchors, metadata, reachability, obsolete paths, and required routing edges. Run `pnpm test:guidance` for valid and deliberately broken fixtures. Neither executes application behavior or guarantees future compliance. For relocated QA helpers, check syntax and `--help` without authenticating or opening a DB connection.
