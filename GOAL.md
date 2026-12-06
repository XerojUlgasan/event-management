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

## Execution

| Owner | Work | Status |
| --- | --- | --- |
| Head | Integration, durable record, independent review and local runtime | Integrated quotation and assistant branches at 87318ba4. Shared state contract afd2dc6a and staff milestones 81cd3b80. Building versioned event scope and policy-gated handoff. |
| Inbox chief | Shared attention tracking, catalog, messages, media and database/API tests | Active isolated child, Sol xhigh |
| Workflow chief | Private work, public milestones, consultation, quotation and gated handoff | Active isolated child, Sol xhigh |
| Experience chief | Customer and organizer UI, filters, composer, panels and frontend cases | Active isolated child, Sol high |

Use the existing API, shared contracts, auth, storage, and web components. Keep prototype controls out of the product. Local implementation and verification are authorized. Main, hosted databases and deployment are outside this change. The head owns the integrated local test room and its shutdown. Actual tests, migrations, runtime and findings will be recorded below.

### Verification ledger

- The existing managed app room `goal3-quotation` serves a separate checkout. Head owns loopback PostgreSQL 17 with pgvector, container `salikha-inquiry-desk-f840`, database `salikha_desk`, volume `salikha-inquiry-desk-f840-data`. Run Node API and Astro from the integration checkout for browser acceptance; stop task-owned processes and container at handoff.
- Verified Prisma migration replay and regenerated Kysely types from this database. Combined migration history and tests pending.
- Private AI intake remains private before consent. Successful submission links to the canonical shared inquiry thread. A business owner sets required evidence and whether an active owner or administrator may confirm. Previous quotations without a scope snapshot require a new issued version before confirmation.
