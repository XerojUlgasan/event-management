# Event-day quotation expiry task list

Plan: [event-day-quotation-expiry-plan.md](event-day-quotation-expiry-plan.md)

## Phase 1 — Persist and enforce quotation expiry

### Task 1 — Add a formal expired quotation lifecycle

- [ ] Add a terminal expired state and audit metadata using a forward-only Prisma/SQL migration.
- [ ] Update the shared quotation contract, API serializers and generated database types; preserve historical quote reads.
- [ ] Cover allowed and rejected lifecycle transitions and migration replay.
- **Acceptance:** expired offers remain in history but cannot be responded to; time expiry, superseding, and accepted-quote withdrawal remain distinct.
- **Verification:** `pnpm db:test test:quotations test:booking-quotations`; `pnpm db:validate`; generate Kysely types from the migrated disposable DB.
- **Dependencies:** None.
- **Likely files:** `apps/api/prisma/schema.prisma`, new quotation migration, `apps/api/src/db/types.ts` (generated), `packages/contracts/src/quotations.ts`, lifecycle/migration tests.
- **Size:** Medium.

### Task 2 — Expire affected quotations atomically and preserve history

- [ ] Expire the whole current sent quote in the same transaction when a quoted day becomes cancelled, moved, or postponed.
- [ ] Serialize day changes against quote sending and customer response.
- [ ] Reconcile stale draft sections so excluded days cannot send and a fresh valid draft is not blocked.
- **Acceptance:** old quote contents and message/history links remain intact; customer response fails after expiry; non-associated quotes are not expired; booking-level cancellation remains non-actionable.
- **Verification:** disposable-PostgreSQL integration tests for cancel, move, postpone, stale draft recovery, response rejection and replacement quote.
- **Dependencies:** Task 1.
- **Likely files:** `apps/api/src/data/event-days/end-event-day.ts`, quotation and day-change services, focused API tests.
- **Size:** Large; keep each caller integration focused.

## Phase 2 — Apply non-quotable and read-only rules

### Task 3 — Align server quote eligibility and mutation guards

- [ ] Reject cancelled, moved and postponed days consistently in prepare, draft-save and send paths.
- [ ] Reject direct organizer edits and Move/Cancel commands for postponed days.
- [ ] Verify remaining eligible days in mixed multi-day bookings still quote successfully.
- **Acceptance:** UI bypasses cannot quote or mutate excluded days; eligible active days continue to work.
- **Verification:** `pnpm db:test test:quotations test:booking-quotations test:event-days test:day-change-requests`.
- **Dependencies:** Tasks 1–2.
- **Likely files:** quotation services, `inquiry-day-actions.ts`, focused API tests.
- **Size:** Medium.

### Task 4 — Update organizer planning and quotation controls

- [ ] Make postponed days fully read-only in planning, including hiding all workflow command buttons.
- [ ] Show expired quotation status/reason and ensure the old version cannot be acted on.
- [ ] Verify **Revise quotation** creates a fresh quote after expiry; add no duplicate edit action unless a concrete gap is proven.
- **Acceptance:** cancelled, moved and postponed days show no edit/move/cancel actions; organizer can create a new quote when eligible days remain.
- **Verification:** `pnpm --dir apps/web run test:e2e tests/quotations/planning-quote-e2e.test.ts`; inspect organizer states and keyboard accessibility.
- **Dependencies:** Tasks 1–3.
- **Likely files:** `InquiryPlanning.tsx`, `InquiryInlinePlanning.tsx`, `Quotations.tsx`, quotation planning Playwright test.
- **Size:** Medium.

## Phase 3 — Confirm customer communication and finish

### Task 5 — Confirm customer visibility and update guidance

- [ ] Verify customer details and itinerary clearly label cancelled, moved and postponed days.
- [ ] Show an expired-offer explanation and retain historical quote details without response actions.
- [ ] Update `docs/booking-planning.md` for non-quotable statuses and fresh quote behavior.
- [ ] Check the assistant booking-facts status response remains accurate; change it only if necessary.
- **Acceptance:** customer sees clear day and quotation states; guidance matches the final behavior; no unrelated assistant behavior changes.
- **Verification:** run customer event timeline tests, customer-side Playwright acceptance, and review the assistant status output and docs.
- **Dependencies:** Tasks 1–4.
- **Likely files:** customer booking detail/timeline components and tests, quotation display, `docs/booking-planning.md`; assistant service only if required.
- **Size:** Medium.

### Final checkpoint

- [ ] Re-run the focused API suites through the disposable database runner.
- [ ] Run customer event timeline tests and the quotation Playwright journey on a verified test room.
- [ ] Run `pnpm check` and `pnpm build`.
- [ ] Verify the final diff, migration replay, retained quote history, status labels, frozen postponed days, and all impact-map rows.
- [ ] Stop task-owned services and record any unavailable evidence; do not modify shared services or data.
