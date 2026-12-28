---
name: background-jobs
description: Implement, investigate, or review Clemora's durable background queue, worker, job types, and retry behavior.
---

# Background jobs

Use this guide with [API](../api/SKILL.md) and the selected task workflow. Inspect the current implementation and its callers before changes; source and package scripts are authoritative. Starting a worker can process queued jobs and make paid provider calls.

## Find the owner

- [Queue data](../../../apps/api/src/data/background-jobs/) owns claims, lease fencing, deduplication, and short state-transition transactions.
- [Job definitions](../../../apps/api/src/services/background-jobs/job-definitions.ts) owns job types, payload schemas, timeouts, and retries. Enqueue inside the initiating transaction through [enqueue-job.ts](../../../apps/api/src/services/background-jobs/enqueue-job.ts).
- [Handlers](../../../apps/api/src/services/background-jobs/handlers/) delegate to domain services. Inspect the [Node worker](../../../apps/api/src/workers/background-jobs.ts), [Edge workers](../../../apps/api/src/constants/edge-job-workers.ts), and [Edge scheduling script](../../../apps/api/scripts/schedule-edge-workers.ts) for actual consumers. An Edge worker with no job types is a timed sweep rather than a queue consumer. A change in the registry also affects queued payloads.

## Change or verify a job

1. Trace the initiating transaction, strict payload, owner/deduplication key, handler, and persisted outcome. Check existing queued payloads before changing the schema or deployment.
2. Add or update the handler and register it with the existing runner. Keep provider calls outside queue transactions. Use `AbortSignal` and fence both queue and domain writes with the current lease. Handlers must tolerate replay, including a crash after an external call.
3. Test atomic enqueue/rollback, duplicates and successors, concurrent claims, expired leases, stale writes, retries, and invalid payloads as applicable. Inspect `pnpm --filter @event-management/api test:background-jobs` and the relevant domain suites in [API scripts](../../../apps/api/package.json). Use isolated fixtures and synthetic providers.
4. For a stuck job or rollout, compare its actual saved type, state, attempts, and lease with deployed consumer registration and scheduler coverage. Verify the completed domain write separately from queue acceptance. Keep errors and logs bounded and sanitized.
