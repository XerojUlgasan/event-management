# Organizer inquiry desk

Implement the approved SALIKHA inquiry studio in the customer and organizer workspaces, backed by the existing authenticated API and PostgreSQL. The integration branch is `codex/organizer-inquiry-desk`, based on `main` at `57d5ffc4`. This file tracks acceptance and verification across sessions.

The product sources are the December 6 organizer inquiry specification in `~/Documents/SALIKHA-Goal-3-Organizer-Inquiry-Spec.md` and the approved local prototype in the main checkout at `.scratch/organizer-inquiry-studio`. The owner's amendments add a distinct **New** filter and explicit **Packages**, **Services** and **Venues** choices for alternatives.

## Acceptance

| Area | Required observable behavior |
| --- | --- |
| Intake and access | One inquiry and conversation per reviewed submission to a business. Retry safely. My Events groups the customer's submissions by organizer. Members can work their business's leads. Other businesses and customers cannot read or change them, including private media. |
| Inbox | All open by default. New is a subset of Needs reply. Opening changes neither. A successful human reply clears only answered messages. Explicit wait remembers its question, survives an ordinary follow-up, can be replaced or cleared. A later customer message or photo restores Needs reply. Failed, repeated and stale sends are safe. Counts, pagination and history use the same status definitions. |
| Brief and feasibility | Distinguish unknown from flexible date. Show submitted scope and unknown values accurately. Three private checks record status, note, scope and time. Agreed scope changes flag affected checks and retain history. |
| Catalog and alternatives | Preview published packages, services or venues for this organizer. Recheck ownership and publication on send. Keep unavailable drafts editable. Sent cards preserve the original snapshot and indicate withdrawal. Sharing changes neither scope nor reservation. |
| Follow-up and closure | One private next action with an organizer-local due date. Complete or reschedule it. Due may overlap waiting or needs reply. Close with a designated reason, require detail for Other and allow a separate public explanation. A customer reply reopens a closed unbooked inquiry with closure history retained. |
| Consultation and quotation | Schedule, move or cancel a call or visit in the thread. Private outcomes and next actions. Issue a versioned itemized quote directly or after consultation. Draft revisions preserve the current issued quote. Customer can identify and read current and previous versions. |
| Confirmation and handoff | Disabled until this business defines authority and evidence. Explicit authorized confirmation pins the agreed issued quote, private evidence, agreed event details and open delivery tasks. One transaction creates one brief and customer milestone, including on retry. No universal deposit assumption. |
| Verification | Add regression cases for status transitions, ownership, draft/retry behavior, privacy and booking. Review contracts, SQL/RLS, API, responsive UI and normal customer and organizer entry points. Run the real application against this checkout's migrated local database. |

## Implementation and review

The implementation is complete on `codex/organizer-inquiry-desk`. Product code is at `76577fdd`. The integration checkout is `/home/zxero/.t3/worktrees/event_management_v2/codex-organizer-inquiry-f8406d5cd6553b89`. The original checkout and remote main both remained at `57d5ffc4` during acceptance.

| Responsibility | Integrated work |
| --- | --- |
| Integration head | Reused the committed quotation and private organizer assistant work at `39077550` and `7afb27d3`. Implemented scope snapshots, private drafts, confirmation policy, unknown dates and integrated browser verification. |
| Inbox chief | `t3/organizer-inquiry-inbox`, `434bdd27`. Implemented scoped catalog and shared attention. |
| Workflow chief | `t3/organizer-inquiry-workflow`, `83576d00`. Implemented private checks, agreements, closure, reminders and consultation. Includes the nested UI worker at `6d6d668c`. |
| Experience chief | `t3/organizer-inquiry-experience`, `2058bf67`. Delivered the organizer desk, customer groups, filters, composer and public timeline. |
| Release corrections | Independently reviewed at `11a20a6e` and rechecked at `7713f66c`. Integrated quote integrity and evidence at `a1c5dba2`, terminal-state parity at `a538e1bf`, private catalog photos and reply retries at `7713f66c`, and legacy chronology and fixture corrections at `89e5933d`. The final two review findings received regression tests and a browser walkthrough at `76577fdd`. |

The full brief retains the original intake. The compact organizer brief shows explicitly agreed dates, guests and venue. The customer-only assistant intake links to the shared business conversation after consent. An organizer owner chooses the required evidence and whether an active owner or an organizer admin may confirm. An older quotation without a scope snapshot requires a new issued version before confirmation. Recording a consultation outcome makes its next action the inquiry's current follow-up, including when its due date is unknown. Only dated tasks enter the due filter.

## Test cases and evidence

| Case | Observed result |
| --- | --- |
| Intake and inbox | A customer signed in, reviewed and submitted an inquiry without a date, then opened its business conversation. New stayed inside Needs reply after opening. Two businesses appeared in mobile My Events. |
| Catalog and wait | The desk offered all three listing types. A venue card with a waiting question survived an ordinary follow-up. A different inquiry's photo had no effect. A photo in the correct thread cleared the wait, retained the due reminder, and restored Needs reply. |
| Withdrawn and private media | Opened the active card's storefront. Withdrawing it rejected a staged send. On reload the historical card retained its original photo and withdrawal label. Its customer and organizer could read the bytes. Another customer and organizer were denied. |
| Brief, consultation and closure | Saved a private crew conflict and agreed on Sunday for 100 guests. The compact brief refreshed and the earlier check needed review. Scheduled, moved, cancelled and completed consultations. Customer views preserved public milestones and excluded staff notes. A customer reply reopened a closed inquiry and retained its closure history. |
| Quote and handoff | Sent version one for 80 guests, saved a revision without replacing it, then issued version two for 100. The owner defined a rule, supplied evidence and explicitly confirmed the version. The authenticated Edge handoff returned the private evidence. The customer's My Events showed confirmation and rejected a later cancellation. A moved 26-hour event retained its next-day end. The handoff carried an undated consultation task. |
| Delivery and layout | Separate customer and organizer Chromium sessions joined private Supabase WebSockets and received messages in both directions without reload. Another business was denied a token. The desktop desk and the 390 px desk and catalog picker were exercised. |

Primary automated cases live in [organizer-inquiries.test.ts](apps/api/tests/organizer-inquiries.test.ts), [inquiry-workflow.test.ts](apps/api/tests/inquiry-workflow.test.ts), [quotation-schedule.test.ts](apps/api/tests/quotation-schedule.test.ts), [organizer-messages-dom.test.mjs](apps/web/tests/salikha/organizer-messages-dom.test.mjs), and [organizer-quotations-dom.test.mjs](apps/web/tests/salikha/organizer-quotations-dom.test.mjs). Cases cover stale and retried writes, denied roles, concurrent cancellation and confirmation, failed revisions, snapshots, publication rechecks, and access to private bytes.

- The final API regression run covered 24 files. **292 passed**, and six opt-in live-model cases skipped. The seven authenticated and unauthenticated Edge transport cases ran against the local Supabase Functions endpoint. The organizer assistant flow also passed with a controlled model.
- All **154 web DOM/SSR cases and 137 web TypeScript cases** passed. The production web build, Node and Edge builds, workspace lint, type, structure and design checks passed. The final generated PostgreSQL types matched the checkout.
- The local Supabase project applied **125 migrations** through `20261206135000_undated_consultation_action`. Confirmed behavior using authenticated application sessions, actual PostgreSQL, private Realtime channels, and a local Wrangler object store. Independent tests also replayed migrations in disposable databases. An active owner membership was provisioned for a synthetic test business to exercise its confirmation rule.
- Head stopped the task-owned web and Node servers, Edge Functions, local R2, Supabase project `inquiry-desk-f840-final`, and PostgreSQL container `salikha-inquiry-desk-f840`. Verified their listeners were closed and volumes preserved. Other rooms continued running. Hosted migrations, deployment, and a live sales pilot are outside this local release.

For an owner walkthrough, open the signed-in organizer workspace and choose **Inquiries**. For the other side, use the customer's **My Events** or its linked **Messages** conversation.

## Inquiry schema consolidation

Migration `20261206140000_simplify_inquiry_metadata` copies confirmation rules into
`organizers.confirmation_rule`, workflow history into `audit_events`, and inbox
attention into `conversations.inquiry_attention`. Workflows retain typed
follow-up fields and store private details and the quotation draft in JSONB.
The event brief supplies the confirmation timestamp and preserves its exact
quotation link. The API uses the existing website contracts.

The upgrade retains the original event brief timestamp. It accepts the legacy
workflow copy at millisecond precision and rejects missing or inconsistent
briefs. The migration test also checks nested nulls, original history IDs and
timestamps, retry and revision uniqueness, tenant ownership, and cascade behavior.

- `pnpm db:test test:inquiry-workflow test:organizer-inquiries test:quotations test:rls`
  passed 47 checks. Eight Edge route unit tests passed. API and website type
  checks and scoped lint and formatting passed.
- The migration applied to the existing `inquiry-desk-f840-final` local preview.
  All six inquiry counts matched in a signed-in browser before and after it.
  The confirmed detail still showed the issued quote version and private
  evidence. The signed-in customer API still returned the confirmation and
  excluded private workflow fields.
- Task-owned test databases stopped. The existing preview remains at
  `http://127.0.0.1:42180`. Its scoped stop command from this worktree is
  `.scratch/inquiry-verification/stop-preview.sh`.

## Organizer Messages redesign

The organizer workspace uses Messages for both general conversations and inquiry triage. The Inquiries view keeps the six server filters and their counts. Existing workspace booking links redirect to the equivalent Messages view or record. Quotations, Schedule, Overview and notifications use the canonical inquiry link.

An inquiry has one reply composer. The header shows the current attention state and distinguishes agreed dates and guest counts from requested values. Event details keeps the original request and private workflow together. Check date and crew opens directly to its feasibility check. The catalog picker still supports packages, services and venues. The thread gives workflow updates a distinct visual treatment using the saved milestone flag.

The UI branch includes the Message Fields schema consolidation from `fa6e84d6`, integrated as `8c5c8178`. Its migration `20261206140000_simplify_inquiry_metadata` was verified on disposable PostgreSQL. The desktop and 390 px walkthrough used this checkout's web and API with the existing migrated organizer fixture database. Test sends and workflow writes were exercised in isolated suites.
