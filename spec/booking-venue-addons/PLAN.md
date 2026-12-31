# SALIKHA · Implementation plan

[Product spec and acceptance cases](SPEC.md) · Approved, 30 December 2026 · Source baseline `97618ada`

**Start with one shared example.** A day has 60 guests, 50 included, the 80-seat option and 80 meals. The quote has 10 package extras and 30 catering extras if 50 meals are included. Every team uses that same day. A second fixture changes only the venue to No venue. Both totals must match.

**Delivery order** · Agree on day and price inputs → build storage, rules and shared controls in parallel → connect the four user workflows → integrate and verify one complete booking.

## 1. Agree on shared inputs first

One integration owner records the field names in the [spec](SPEC.md#api-contracts), example payloads, fixture IDs, errors and expected line keys. Resolve any differences with current contracts once. Keep all unrelated fields, submission keys, role checks, draft patch semantics and existing quantity limits.

- Distinguish an unfinished draft, included option, separate venue and explicit No venue. Include the actual selected venue ID only when applicable. Keep the option list separate from the choice.
- Use the existing guest count for attendance. Derive package excess. Keep requested service totals separate from item quantities. Identify a line by day, owner kind, owner ID, charge type and add-on ID where present.
- Keep one shared eligibility function, one service terms resolver and one price calculator. No duplicate formulas in React components, quotation serializers or database queries.
- Agree on examples for zero, one and several eligible venues, package-only, service-only, separate venue and a package with no own extras. Include AC-8 as the reference receipt.

**Exit** · Every contributor can construct the same input and predict the same venue, line keys, amounts and errors. No feature coding is part of this document delivery.

## 2. Parallel foundations

After step 1 these work packages can start together. Each has one writer for its shared files.

| ID | Owner and boundary | Deliverable | Ready when |
|---|---|---|---|
| A | Database · Prisma, SQL migrations, generated Kysely types, seeds | Replace the single venue link with organizer-scoped options. Require positive capacity. Persist day choice kind, service contents, item definitions and quantities. Extend the quotation SQL check for service items. | Clean disposable database migrates and seeds. Invalid links, duplicate choices and malformed quote lines fail. |
| B | Shared rules · `packages/contracts/src` | Day and catalog schemas, service terms, attendance warnings, venue eligibility and end time. Extend `priceBookingDay` for selected venue source and service items. Keep integer minor units. | Fixtures for AC-1 through AC-10 produce expected eligibility, times and prices. |
| C | Shared UI · reusable catalog and booking controls | Reuse package contents, steppers, warnings and compact cards. Expose controlled inputs for venue choice and grouped extras. Use fixture data until B lands. | Controls render named owners, accessible disabled reasons and independent quantities. No pricing logic in components. |
| D | QA preparation · fixtures and journey design | Map existing tests to the cases below. Prepare one customer and organizer scenario plus a second organizer for denial tests. Coordinate seed changes through A. | Each case has a role, record, expected result and evidence owner. |

**Integration point** · Merge A and B before connecting database writes. C can proceed with agreed examples and must adopt B's actual types before integration. D owns the shared journey files. Each lane owns its focused tests. Run resource-intensive jobs one at a time.

## 3. Parallel application work

The four tracks can overlap. The customer and organizer tracks share **one** booking API owner. Each can build against fixtures while waiting for that owner. The table distinguishes when work can start from when it can finish.

| Track | Can start after | Responsibilities | Finish dependency |
|---|---|---|---|
| E · Catalog | A + B for API, B + C for UI | Validate venue and package edits in both directions. Build multi-select and service tabs. Return eligible options, service content, effective terms and item definitions in organizer and public catalog reads. | Reopen saved entries and validate search and previews with real catalog data. |
| F · Customer booking | B + C | Wire storefront estimate, discovery, guest input, venue chooser, sign-in return, wizard, review, draft and customer edits. Handle item-only extras, multi-day sharing and service-only entry. | E reads and H writes. Reopen after sign-in and submit. |
| G · Organizer Planning | B + C | Use the same controls for Add day and Edit day. Populate inclusions, compute end time, align cards, show warnings and read back the selected venue. | E reads and H writes. Reopen via Messages and event details. |
| I · Quotations | A + B | Extend line generation, matching, save checks, revisions, receipt and totals. Verify authorized prices and quantity × rate against the day. Keep organizer adjustments separate. | H persisted day and F/G real choices. Compare customer receipt with AC-8. |

**H · Shared booking API** runs alongside E, F, G and I after A + B. It owns input mapping, draft resolution, intake, requested changes, organizer mutations, transaction checks, day reads, overview and filters. Reuse E's catalog lookup shape. Remove all fallback paths that can restore a package venue. Confirm the selected option still belongs to the package and fits at write time. Include changes made after opening an editor.

**Avoid merge conflicts**

- A alone edits migrations, generated database types and seed scripts. Generate types from the migrated disposable database using the project's `pnpm db:generate` workflow.
- B alone edits common contracts and pricing. H owns booking controllers and day DTO mapping. E owns catalog DTOs. I owns quotation mappings. Route any new shared fields through B.
- C owns reusable controls. E owns catalog editors, F owns `CatalogContent.tsx` and the wizard, G owns `InquiryDayEditor.tsx` and day cards. I owns quotation components. Integrate shared dialog changes through one owner.
- Each track can run isolated checks. Serialize migrations on the same database, edits to the same test file, shared browser sessions and the final verification run.

## 4. Integrate in this order

1. **Catalog and state.** Combine A, B, C, E and H. Create the package and services through the organizer UI. Verify public and organizer read models agree. Confirm No venue cannot fall back through SQL, DTO mapping or display code.
2. **Both editors.** Connect F and G to the same stored day. Compare sign-in handoff, saved inquiry, organizer edit and customer reload. Check the existing request size limits and URL serialization with the largest supported selection. Never silently truncate a list.
3. **Quote and receipt.** Connect I. Compare line identities, quantities and centavos through save, revision and customer review. Verify the accepted quote feeds the existing payment amount and deposit rules. No real money movement.
4. **Full verification.** Run the matrix below on the integrated revision. Correct failures and rerun affected cases. Update the existing catalog, booking intake and quotation specifications to remove superseded single-venue and advisory-capacity text.

The critical dependencies are shared contracts and database shape, followed by a saved day and a verified quotation. Four screens can look complete before that path works.

## Acceptance and evidence

Use [AC-1 through AC-12](SPEC.md#acceptance-criteria) as the expected results. Extend the closest existing cases. For each role, verify entry, change, submission and reload. Check the same authorized record through the API and database. Capture the exact revision, target, action, expected result, observation and pass, fail or unverified status.

| Cases | Where to verify | Required evidence |
|---|---|---|
| AC-1, AC-6 | Organizer catalog, package and venue APIs, database constraints | Valid save and reopen, invalid and cross-organizer writes rejected, no partial links, both rate fields and preview visible |
| AC-2, AC-3, AC-4, AC-5 | Discovery, wizard, day editor, overview and filters | Below, equal and above limits. Swap packages and venues. Explicit and automatic No venue survive reload. Base stays unchanged. |
| AC-7, AC-8, AC-10 | Shared calculator, sign-in return, stored selections, quotation and customer receipt | Same owner IDs and quantities, ₱177,000 reference total, independent 80-meal order, item-only service and two distinct dates |
| AC-9, AC-12 | Organizer and customer desktop and mobile views | Next-day end time, keyboard flow, readable prices and warnings, no clipping or stretched cards |
| AC-11, EC-1 through EC-5 | Session-scoped API, drafts, retries and transaction rollback | Invalid IDs, missing rates, stale data, network interruption and duplicate submission do not silently lose selections or create extra charges |

**Test sequence for implementation**

1. Confirm the assigned checkout, target, migrations and fixtures. Use a disposable database and a scoped test room. No legacy booking backfill. No shared database reset. Run heavy commands through `/home/zxero/.local/bin/agent-heavy -- COMMAND`.
2. Start with focused contract and pricing checks. Then use the API scripts `test:packages`, `test:booking-day-price`, `test:booking-requests`, `test:inquiry-workflow`, `test:quotations` and `test:booking-quotations`. Confirm each database suite's target before running.
3. Run web `test:catalog`, `test:booking` and `test:proposal-status`. Extend the existing storefront intent and inquiry day editor tests. Check type safety, affected builds and project-required checks.
4. Run Playwright in headless Chromium with one worker and separate authenticated contexts. Extend `organizer-catalog-e2e.test.ts`, `venue-catalog-e2e.test.ts`, `booking-wizard-e2e.test.ts`, `package-service-pricing-e2e.test.ts` and `booking-full-flow-e2e.test.ts`. Inspect desktop and mobile layouts separately with Browser Use or Computer Use.
5. Compare a successful path and rejected save against database rows. Verify no unintended venue row, charge, notification or duplicate selection. Record remaining gaps and stop only task-owned services.

## Adjacent event work

These earlier requests can progress separately from venue pricing. They do not change the agreed price rules. Keep their changes and checks distinct.

| Work | Parallel start and handoff | Acceptance check |
|---|---|---|
| Day-card preview | Build the right sidebar and chat toggle against sample content while C is built. Coordinate card wiring with G and use E's final preview data. | Clicking a package, venue or service shows its details instead of chat. Chat restores the same conversation and unsent draft. Edit and delete controls remain separate. |
| Customer confirmation | Trace existing customer states immediately. Coordinate shared quotation components with I. Keep organizer day decisions and customer quotation acceptance separate. | An eligible customer can find Review quotation, Accept quotation and Pay down payment when applicable. Pending and expired states explain the next action. |
| Payment notices | Work independently from catalog and price changes. Use the verified payment transition and existing notification infrastructure. Coordinate any schema edits with A. | For each successful payment, the organizer gets Payment received and the payer gets Payment sent. Replayed events produce no duplicates. Pending, expired or canceled attempts produce no success notices. Test recipients and exclusions in separate sessions. |

## Source map

Paths are relative to the SALIKHA checkout at `97618ada`. These are inspection anchors, not an exhaustive edit list.

| Area | Source and reason |
|---|---|
| Persistence | `apps/api/prisma/schema.prisma` owns catalog versions and day rows. `apps/api/prisma/migrations/20261227100000_quotation_line_quantities/migration.sql` shows why a new migration must allow service item lines. |
| Rules | `packages/contracts/src/catalog-service-terms.ts`, `packages/contracts/src/booking-day-choices.ts`, `packages/contracts/src/booking-day-price.ts` and `packages/contracts/src/booking-draft.ts` own rate resolution, guest normalization, pricing and day choices. |
| Catalog | `apps/api/src/services/packages/package-rules.ts`, `apps/web/src/components/catalog/PackageContentsFields.tsx`, `apps/web/src/components/catalog/ServiceEditor.tsx` and `apps/web/src/components/workspaces/organizer/catalog/VenueEditor.tsx` cover validation and editing. |
| Customer | `apps/web/src/lib/utils/catalog/customer-discovery.ts`, `apps/web/src/components/catalog/CatalogContent.tsx`, `apps/web/src/lib/services/salikha/storefront-intent.ts` and `apps/web/src/components/booking-requests/booking-wizard-day.ts` cover discovery, estimate, handoff and package swaps. |
| Day state | `apps/api/src/services/booking-requests/resolve-customer-day.ts`, `apps/api/src/data/booking-requests/booking-intake.ts`, `apps/api/src/data/booking-requests/effective-day-venue.ts` and `apps/api/src/data/booking-requests/list-booking-event-days.ts` cover normalization, persistence and fallback. |
| Organizer | `apps/api/src/services/booking-requests/inquiry-day-actions.ts`, `apps/web/src/components/workspaces/organizer/operations/InquiryDayEditor.tsx` and `apps/web/src/components/workspaces/organizer/operations/InquiryDayDetails.tsx` cover edits and readback. |
| Quote and payment | `apps/api/src/services/quotations/daily-quotation.ts`, `apps/web/src/components/messages/CustomerEventDetails.tsx`, `apps/web/src/components/quotations/Quotations.tsx`, `apps/api/src/services/booking-payments/fulfill.ts` and `apps/api/src/data/notifications/create-notification.ts` cover lines, customer actions, payment capture and notices. |
