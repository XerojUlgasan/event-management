# Trace the assistant in source

Use [structure and naming](structure-and-naming.md) for placement and [standards](standards-and-verification.md) for execution rules.

1. Trace the triggering message from its [HTTP route](../../../../apps/api/src/controllers/messages/) or the [image job handler](../../../../apps/api/src/services/background-jobs/handlers/process-image-message.ts) into [runAssistantTurnService](../../../../apps/api/src/services/ai/run-assistant-turn.ts). Verify trusted identity, message ownership, AI version, and the history cutoff for the triggering message.
2. Inspect [assistant-context.ts](../../../../apps/api/src/services/ai/assistant-context.ts) for server-supplied facts and prior-call continuation, then inspect the [agent factory](../../../../apps/api/src/services/ai/agents/create-customer-service-agent.ts) for model selection, the explicit tools map, and budgets. The map key is the name exposed to the model.
3. For a public read, follow [the search adapter](../../../../apps/api/src/services/ai/tools/search-public-catalog.ts) into its [service](../../../../apps/api/src/services/ai/search-public-catalog.ts) and [data query](../../../../apps/api/src/data/ai/search-public-catalog.ts). Use its description, schema, and audited execute callback as the composition example. For a scoped read, inspect [the proposal adapter](../../../../apps/api/src/services/ai/tools/get-my-package.ts) for server-bound dependencies and a bounded audit projection.
4. Follow [reply persistence](../../../../apps/api/src/data/messages/create-assistant-message.ts) to verify activity checks, deduplication by trigger, and linkage to completed calls. Test normal replies, direct replies without tools, and cancellation before commit.

## Conversation memory

Trace [memory storage](../../../../apps/api/src/data/messages/conversation-memory.ts) and the [update adapter](../../../../apps/api/src/services/ai/tools/update-conversation-memory.ts) together. Verify the latest trigger and saved revision under concurrent writes. Treat saved notes as context whose claims still need verification.

## Human handoff mutation

Use the [handoff adapter](../../../../apps/api/src/services/ai/tools/request-human-handoff.ts) and its [transaction](../../../../apps/api/src/data/messages/request-human-handoff.ts) as the mutating example. Check replay, takeover, and rollback if audit linkage fails. Verify the turn returns the committed acknowledgement when the mutation intentionally cancels generation.
