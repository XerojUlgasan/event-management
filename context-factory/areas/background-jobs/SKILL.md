---
name: background-jobs
description: Trace or change SALIKHA background jobs, worker registration, retries, and scheduled sweeps.
---

# Background jobs

Use this guide with [API](../api/SKILL.md) and the selected task workflow. Inspect the current implementation and its callers before changes; source and package scripts are authoritative. Starting a worker can process queued jobs and make paid provider calls.

## Find the owner

- [Queue data](../../../apps/api/src/data/background-jobs/) owns claims, lease fencing, deduplication, and short state-transition transactions.
- [Job definitions](../../../apps/api/src/services/background-jobs/job-definitions.ts) owns job types, payload schemas, timeouts, and retries. Enqueue inside the initiating transaction through [enqueue-job.ts](../../../apps/api/src/services/background-jobs/enqueue-job.ts).
- [Handlers](../../../apps/api/src/services/background-jobs/handlers/) delegate to domain services. Inspect the [Node worker](../../../apps/api/src/workers/background-jobs.ts), [Edge workers](../../../apps/api/src/constants/edge-job-workers.ts), and [Edge scheduling script](../../../apps/api/scripts/schedule-edge-workers.ts) for actual consumers. An Edge worker with no job types is a timed sweep rather than a queue consumer. A change in the registry also affects queued payloads.

## Notification and reminder jobs

- Start at [notification creation](../../../apps/api/src/data/notifications/create-notification.ts) and [email delivery tests](../../../apps/api/tests/notification-emails.test.ts). The notification, email record, and job share a transaction. Preserve the enqueue lock bypass. A caller holding a job row lock can deadlock with the heartbeat. Use distinct source event IDs and verify recipient eligibility again at send time.
- For [subscription reminders](../../../apps/api/src/services/subscriptions/send-subscription-reminders.ts), trace the scheduler, expiry-based deduplication, and renewal cleanup. Verify the scheduler fires without queued jobs and the email worker delivers what it queues.
- Check `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and `WEB_ORIGIN` in the target environment. A configured local worker can send real email to demo accounts. Use synthetic providers for isolated checks.

## Change or verify a job

1. Trace the initiating transaction, strict payload, owner/deduplication key, handler, and persisted outcome. Check existing queued payloads before changing the schema or deployment.
2. Add or update the handler and register it with the existing runner. Keep provider calls outside queue transactions. Use `AbortSignal` and fence both queue and domain writes with the current lease. Handlers must tolerate replay, including a crash after an external call.
3. Test atomic enqueue/rollback, duplicates and successors, concurrent claims, expired leases, stale writes, retries, and invalid payloads as applicable. Inspect `pnpm --filter @event-management/api test:background-jobs` and the relevant domain suites in [API scripts](../../../apps/api/package.json). Use isolated fixtures and synthetic providers.
4. For a stuck job or rollout, compare its actual saved type, state, attempts, and lease with deployed consumer registration and scheduler coverage. Verify the completed domain write separately from queue acceptance. Keep errors and logs bounded and sanitized.
