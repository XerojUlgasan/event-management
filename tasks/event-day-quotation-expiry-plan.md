# Goal and implementation plan: Event-day changes and quotations

Source: user-provided issue image (no issue number supplied).

## Goal

Make event-day status changes safe and clear across customer details, organizer planning, and quotations. Customers can see when a day is cancelled, moved, or postponed. Organizers cannot edit or issue quotations for those days. If a day already included in a current quotation becomes cancelled, moved, or postponed, formally expire the whole booking quotation, prevent customer responses to it, preserve its historical record, and let the organizer prepare a fresh quotation for the remaining quote-eligible days.

## Confirmed product decisions

- “Rescheduled” includes event-day statuses `moved` and `postponed`.
- `cancelled`, `moved`, and `postponed` days are not quote-eligible.
- If any day included in a current sent quotation enters one of those statuses, expire the entire booking quotation. Retain the old quote, terms, line items, snapshots, and message history.
- A `postponed` day is fully read-only in organizer planning, including Move and Cancel commands. This leaves it frozen until another workflow changes it; do not silently restore those commands.
- A customer reschedule of a still-requested day keeps the existing quotation review-gate behavior; it does not formally expire a sent quote. Customer cancellation of a requested day does expire a quote containing that day.
- The existing organizer action is labelled **Revise quotation**. Verify that it permits a fresh quote after expiry; do not add a duplicate “Edit quotation” control unless a concrete usability gap remains.
- Customer-requested changes to confirmed days remain requests for organizer review; do not bypass that existing approval flow.

## Current-source evidence

- Customer event details render all day statuses using `BookingEventDays` and `bookingEventDayStatusLabels`; the dashboard has a separate itinerary/action flow: `apps/web/src/components/booking-requests/{BookingDetails,BookingRequestDisplay,CustomerEventTimeline}.tsx`.
- Organizer planning already separates moved/cancelled history, but postponed days currently retain Move/Cancel commands: `apps/web/src/components/workspaces/organizer/operations/{InquiryPlanning,InquiryInlinePlanning}.tsx`.
- Quote preparation and sending already reject some closed days, but postponed remains eligible: `apps/api/src/services/quotations/{daily-quotation,send-quotation}.ts` and `apps/web/src/components/quotations/Quotations.tsx`.
- A plan mismatch can prevent response to a quote without changing its persisted `sent` status. Formal expiry therefore needs a lifecycle, contract, and customer-display change: `apps/api/src/services/quotations/booking-quotation.ts`, `packages/contracts/src/quotations.ts`, and `apps/api/prisma/migrations/20261221023000_booking_quotations/migration.sql`.
- Day status changes have multiple API paths, including organizer inquiry actions and event-day services. Whole-booking cancellation is separate and already closes response eligibility: `apps/api/src/services/booking-requests/{inquiry-day-actions,cancel-scheduled-event-days,cancel-booking-request}.ts` and `apps/api/src/services/event-days/{cancel-event-day,move-event-day}.ts`.
- `docs/booking-planning.md` documents quote versions and moved days but not formal expiry after a day change.
- Existing focused coverage is in `apps/api/tests/{quotations,booking-quotations,event-days,day-change-requests}.test.ts` and `apps/web/tests/{quotations/planning-quote-e2e,booking-requests/customer-event-timeline}.test.ts`.

## Design and safety constraints

- Prefer a persisted terminal quotation state such as `expired`, with an expiry timestamp and reason distinct from normal time-based `expiresAt`. Confirm the exact column names and migration shape against current Prisma and database constraints during implementation.
- Keep sent quotation contents immutable; expiry changes lifecycle metadata, not quoted prices or snapshots. Keep superseded versions distinct from expired versions.
- Expire the quotation and change the event-day status in the same transaction. Serialize this against quotation send and customer response so a response cannot succeed after the day change commits.
- Reconcile or invalidate stale draft sections for newly non-quotable days. A stale draft must not be sendable or prevent creating a valid fresh draft for remaining eligible days.
- Use one server-owned eligibility rule across prepare, save, send, and organizer UI. Preserve existing behavior for requested and scheduled days except where the confirmed rules require a change.
- Keep customer status display and AI booking-facts status values compatible. The assistant response is a compatibility check, not a request to add AI behavior.
- Reuse existing `Badge` and `Button` exports for UI work. Keep booking-specific rules in `apps/web` / `apps/api`; add no shared UI primitive unless inspection finds a real reusable gap.
- Update the issue-specific plan files below; preserve the completed sign-in records in `tasks/plan.md` and `tasks/todo.md`.

## Task list

### Phase 1 — Persist and enforce quotation expiry

1. **Add a formal expired quotation lifecycle.** Define the terminal status and audit metadata in the Prisma schema and SQL migration; update the shared quotation contract and generated API types/serializers. Keep prior versions readable and immutable.  
   **Acceptance:** a sent quote can transition to expired through the intended system action; invalid transitions remain rejected; normal time-based expiry, superseding, and accepted-quote withdrawal remain distinct. Migration replay and schema validation pass.  
   **Likely files:** `apps/api/prisma/schema.prisma`, a new migration under `apps/api/prisma/migrations/`, generated `apps/api/src/db/types.ts`, `packages/contracts/src/quotations.ts`, focused migration tests.  
   **Verification:** quotation lifecycle and migration tests; `pnpm db:validate`; regenerate generated types from the migrated disposable database rather than editing them by hand.  
   **Dependencies:** none. **Scope:** medium.

2. **Expire affected quotations atomically and preserve history.** Apply expiry when a quoted day changes to cancelled, moved, or postponed, through every applicable day-change path. Ensure response and send operations serialize against the status change. Reconcile stale draft sections so excluded days cannot be sent and do not strand the organizer from creating a fresh quote.  
   **Acceptance:** changing one included day expires the whole current sent booking quote; its history, old terms, items, and message links remain readable; customer response is rejected; no current quote is expired when it does not contain the changed day; stale drafts cannot send or block a valid replacement. Whole-booking cancellation continues to close offers safely.  
   **Likely files:** `apps/api/src/data/event-days/end-event-day.ts`, `apps/api/src/services/quotations/{booking-quotation,respond-quotation,send-quotation}.ts`, day-change services, and focused API tests.  
   **Verification:** disposable-PostgreSQL integration cases for cancellation, move, postponement, stale drafts, customer response, replacement quote, and transaction/race behavior.  
   **Dependencies:** Task 1. **Scope:** large; keep the lifecycle helper and its focused tests together, then integrate each caller.

### Phase 2 — Apply the non-quotable and read-only rules

3. **Align server-side quote eligibility and day mutation guards.** Reject `cancelled`, `moved`, and `postponed` days consistently during preparation, draft save, and send. Prevent direct organizer mutation of a postponed day as well as hiding its UI actions.  
   **Acceptance:** no excluded day can be quoted through any API path; active quote-eligible requested days can still be priced and sent; postponed-day detail edits and Move/Cancel commands are rejected server-side; cancelled/moved history remains immutable.  
   **Likely files:** `apps/api/src/services/quotations/{daily-quotation,send-quotation}.ts`, `apps/api/src/services/booking-requests/inquiry-day-actions.ts`, and quotation/event-day API tests.  
   **Verification:** API tests for prepare/save/send and direct mutation attempts, including mixed multi-day bookings.  
   **Dependencies:** Tasks 1–2. **Scope:** medium.

4. **Update organizer planning and quotation controls.** Render postponed days as read-only, removing all edit and workflow command controls for that status. Keep the existing **Revise quotation** path if it can create a fresh quote after an offer expires; expose the expired status and reason in quotation history without making the old offer actionable.  
   **Acceptance:** no edit, move, or cancel action is offered for cancelled, moved, or postponed days; expired quotations are visibly non-actionable; an organizer can create/send a fresh quote for remaining eligible days when any exist; no duplicate edit button is introduced.  
   **Likely files:** `apps/web/src/components/workspaces/organizer/operations/{InquiryPlanning,InquiryInlinePlanning}.tsx`, `apps/web/src/components/quotations/Quotations.tsx`, and the focused planning/quotation browser test.  
   **Verification:** Playwright organizer flow against the test room; inspect read-only and expired states; verify keyboard/accessibility behavior and reuse existing UI primitives.  
   **Dependencies:** Tasks 1–3. **Scope:** medium.

### Phase 3 — Confirm customer communication and finish

5. **Verify customer status visibility and update operational guidance.** Keep clear Cancelled, Moved, and Postponed labels in customer event details and ensure the dashboard does not present inactive moved/cancelled dates as current. Explain quote expiry and fresh quotation behavior in `docs/booking-planning.md`.  
   **Acceptance:** details show the status of each changed day; an expired quotation tells the customer that it is no longer actionable and a fresh quote is needed; the AI booking-facts tool still returns accurate day statuses; guidance matches the implemented status and quotation rules.  
   **Likely files:** `apps/web/src/components/booking-requests/{BookingDetails,BookingRequestDisplay,CustomerEventTimeline}.tsx`, their focused tests, `apps/api/src/services/ai/get-my-booking-facts.ts` only if compatibility needs an adjustment, and `docs/booking-planning.md`. Avoid production edits where existing labels already satisfy the behavior.  
   **Verification:** customer detail/timeline tests; customer-side Playwright acceptance; inspect the assistant response for the existing status values; documentation review.  
   **Dependencies:** Tasks 1–4. **Scope:** medium.

## Checkpoints

- **Lifecycle checkpoint (Tasks 1–2):** database migration replays; quote expiry and customer response rejection are proven through API tests; history is retained; stale drafts are handled.
- **Behavior checkpoint (Tasks 3–4):** API eligibility and organizer read-only states agree; an organizer can create a fresh quote for remaining eligible days; no excluded day can be submitted by bypassing the UI.
- **Completion checkpoint (Task 5):** customer labels, quote messaging and docs agree; focused API/web checks and full project checks pass; final impact check covers every mapped area.

## Verification commands

- `pnpm db:test test:quotations test:booking-quotations test:event-days test:day-change-requests`
- `pnpm --filter @event-management/web exec node --test tests/booking-requests/customer-event-timeline.test.ts`
- `pnpm --dir apps/web run test:e2e tests/quotations/planning-quote-e2e.test.ts`
- `pnpm check`
- `pnpm build`

Use the disposable database procedure for API integration suites. For browser tests, follow the QA guide: verify a compatible test room and its checkout before running Playwright, use the normal UI/API path, inspect the final customer and organizer states, and stop only task-owned services. Do not start a room or touch shared data during planning.

## Risks

| Risk | Mitigation |
|---|---|
| Existing database triggers assume only draft/sent/superseded statuses. | Review constraints and transition triggers; add a forward-only migration and replay it against disposable databases with existing quote states. |
| Customer acceptance races with day cancellation or a new send. | Use the established booking/quotation locks and a single transaction; add an integration case that proves the committed result cannot be both accepted and expired. |
| A stale draft contains the changed day and the unique draft-per-booking rule blocks a replacement. | Reconcile its sections atomically; test both retained active days and the no-eligible-days case. |
| Freezing postponed days may leave them unresolved. | Treat this as confirmed behavior, not an accidental omission; expose the Postponed status, document it, and do not add hidden organizer actions. |
| A whole-booking quote also includes unaffected days. | Expire the whole quote as confirmed, retain its full snapshot, and require a new version containing only eligible days. |
| The edit control already exists under a different label. | Verify availability after expiry before changing UI; reuse the current revision flow rather than duplicating it. |

## Scope exclusions

- Do not delete, rewrite, or reprice sent quotation history.
- Do not change customer-requested rescheduling approval behavior.
- Do not redesign quotation composition or add a new shared UI component without a demonstrated gap.
- Do not change unrelated sign-in plan/task files.
