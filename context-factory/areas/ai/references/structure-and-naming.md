# AI structure and naming

Use this page to decide where a change belongs. Follow the [code walkthrough](code-examples.md) for runtime composition and [standards](standards-and-verification.md) for execution rules.

## Current owners

The assistant stays in `apps/api/src/services/ai/`, alongside its API consumers and business dependencies. Introduce a shared workspace package when a second real server consumer needs it.

| Responsibility | Owner |
| --- | --- |
| Turn entry, context, cancellation and reply coordination | [run-assistant-turn.ts](../../../../apps/api/src/services/ai/run-assistant-turn.ts) and [assistant-context.ts](../../../../apps/api/src/services/ai/assistant-context.ts) |
| Model configuration, SDK registration, and instructions | [models.ts](../../../../apps/api/src/services/ai/models.ts), [agents](../../../../apps/api/src/services/ai/agents/), and [prompts](../../../../apps/api/src/services/ai/prompts/) |
| SDK tool adapters, provider adapters, and application-defined sequences | [tools](../../../../apps/api/src/services/ai/tools/), [retrieval](../../../../apps/api/src/services/ai/retrieval/), and [workflows](../../../../apps/api/src/services/ai/workflows/) |
| SQL and durable execution | [AI data](../../../../apps/api/src/data/ai/), domain data modules, and the [background jobs area](../../background-jobs/SKILL.md) |

## Extending the assistant

1. Define the capability's audience, allowed inputs, result, and failure behavior from the approved requirements. Determine which values are model choices and which must come from the authorized turn.
2. Put domain behavior in the existing domain service. Use `services/ai/` for AI-specific orchestration/search policy and `data/<domain>/` for SQL. Reuse these owners rather than copying business rules into an SDK callback.
3. Add a purpose-named tool factory under `tools/` when the model must choose that capability. Bind trusted dependencies when constructing it, then register its camelCase key explicitly in the agent's `tools` map. Keep tool use model-selected from the first step. Update descriptions and prompt instructions for source selection and interpretation.
4. Extend the existing turn entry and audit path as needed. A new tool does not require another HTTP endpoint, agent, or generic registry. Add public contracts or UI only when the authorized consumer needs them.

Route middleware does not execute when a tool calls a service directly. Pass trusted owner scope to domain services and inspect their checks; for example, a customer tool calling [getBookingRequestService](../../../../apps/api/src/services/booking-requests/get-booking-request.ts) must supply its customer argument.

An agent chooses tools; a workflow defines steps in code. Add a workflow for a concrete multi-step responsibility, and a separate decision module only when a typed model assessment improves the flow. Neither folder provides durable execution. Do not create unused classifiers, handoff adapters, or placeholder trees.

HTTP validation, sessions, OpenAPI, and response mapping stay with the existing controller family. Follow [API structure](../../api/references/structure-and-routes.md) if route registration changes, including Node and Edge. Model credentials/configuration stay server-side in the existing env owner. Behavior tests belong under `apps/api/tests/ai/`; domain suites retain their own responsibilities.

## Naming and imports

Use kebab-case files named for their operation, such as `tools/search-public-catalog.ts`. Follow existing exports: `runAssistantTurnService`, `createCustomerServiceAgent`, `createSearchPublicCatalogTool`, `searchPublicCatalog`, and `customerServicePrompt`. Tool names should communicate action and audience; service exports retain their domain terminology. Use normal direct imports with the existing NodeNext `.js` suffix.

Keep prompts as TypeScript strings/builders so Node and Edge can load them without runtime filesystem access. Add a registry, base agent, provider abstraction, or Markdown loader only for a demonstrated need, and verify affected runtimes.
