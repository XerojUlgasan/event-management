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
| Head | Integrated contracts, quotations, confirmation, and local acceptance | Integrated at 11a20a6e. Added explicit confirmation rules, immutable scope and tests. Final runtime review in progress. |
| Inbox chief | Attention, scoped catalog, messaging and attachment access | Integrated 434bdd27. Chief passed 104 tests in isolation. |
| Workflow chief | Feasibility, agreed details, follow-up, closure and consultations | Integrated 83576d00, including nested UI worker 6d6d668c. Revision guard verified. |
| Experience chief | Organizer and customer UI, filters, composer and public milestones | Integrated 2058bf67. Passed 74 focused DOM/SSR tests and 136 TypeScript tests. |
| Release review chief | Independent read-only review of integrated implementation | Returned two release blockers and five follow-up findings; corrections and regression tests are in progress. |

Use the existing API, shared contracts, auth, storage, and web components. Keep prototype controls out of the product. Local implementation and verification are authorized. Main, hosted databases and deployment are outside this change. The head owns the integrated local test room and its shutdown. Actual tests, migrations, runtime and findings will be recorded below.

### Verification ledger

- The existing managed app room `goal3-quotation` serves a separate checkout. Head owns loopback PostgreSQL 17 with pgvector, container `salikha-inquiry-desk-f840`, database `salikha_desk`, volume `salikha-inquiry-desk-f840-data`. Run Node API and Astro from the integration checkout for browser acceptance; stop task-owned processes and container at handoff.
- Verified Prisma migration replay and regenerated Kysely types from this database. Combined migration history and tests pending.
- Private AI intake remains private before consent. Successful submission links to the canonical shared inquiry thread. A business owner sets required evidence and whether an active owner or administrator may confirm. Previous quotations without a scope snapshot require a new issued version before confirmation.

- Browser acceptance to date covers authenticated customer intake, unknown date review, business conversation, explicit alternative categories, wait-preserving replies, a customer image and organizer-scoped access to real local object storage. Integrated browser and regression passes continue.

### Integrated acceptance and release review

- The authenticated Chromium walkthrough on the local Astro and Node stack passed. Desktop exercised each picker, attached a venue and retained a waiting question after an ordinary reply. An image to the other business did not change this inbox. A photo to the original inquiry restored Needs reply and retained its due follow-up. Verified authorized reads and unrelated account denials against the local object store. The 390 px desk and picker fit the viewport.
- Recorded a private crew conflict and agreed a new date and 100 guests. The compact brief refreshed and the affected feasibility check flagged review. Scheduled, moved and cancelled a consultation, then recorded a private outcome. Closed with a public explanation, replied as the customer, verified reopening and preserved history, and opened both businesses in mobile My Events.
- The owner walkthrough used a synthetic owner membership in the task database. Saved and issued an 80-guest quotation, recorded an agreement for 100, saved a revision while version one remained current, and sent version two. Configured the business rule and supplied private evidence. Confirmed the handoff and verified the public milestone in the signed-in customer's browser.
- The independent review traced seven issues at 11a20a6e. Three isolated correction owners cover quote transaction ordering, event hours, evidence and body limits; terminal states and actor controls; catalog photos and alternate organizer inbox sends. Head verifies integrated fixes. The first integrated web pass scored 143 JavaScript and 136 TypeScript cases. Added a compact brief DOM regression and updated legacy fixtures to the unified intake contract.
- Head is replaying final migrations on a separate local Supabase project `inquiry-desk-f840-final` to exercise authenticated Realtime. Head owns this project's shutdown; all earlier rooms remain separate.
