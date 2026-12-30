# Booking, venue and add-on verification

30 December 2026 · Local code revision `b4bf413324c9` on `feat/booking-venue-addons`, based on `97618ada`. Results cover the integrated working tree across focused runs and reruns. See [acceptance criteria](SPEC.md#acceptance-criteria) and the [plan](PLAN.md#acceptance-and-evidence).

## Results

| Check | Result | Evidence |
| --- | --- | --- |
| Catalog and capacity | Passed | Saved, edited and reopened listings. The editor rejected undersized venues. API tests covered required capacity, duplicate choices, tenant isolation and incompatible edits. |
| Attendance and venue choice | Passed | A venue for 50 failed at 60 guests while a venue for 80 qualified. The browser kept direct input over the largest capacity and selected No venue. Below the package allowance, the base price remained unchanged. API tests exercised explicit No venue after reload and venue filters. |
| Service editor | Passed | Saved a service note, exclusion and ₱250 item, checked the preview and reopened values. Three hours at ₱1,500 plus the item cost ₱4,750. After editing the rate to ₱1,750, the same selection cost ₱5,500. |
| Independent quantities | Passed | Shared calculator checks covered 80 service portions for 50 attendees and two services with identically named items on separate days. The organizer saved 150 meals for 120 guests. Customer readback and a direct SQL query agreed. |
| Estimate, sign-in and quotation | Passed | ₱150,000 base + ₱13,000 guests + ₱10,000 catering + ₱1,000 booth + ₱3,000 fountain = ₱177,000. Removing the fountain gave ₱174,000. After sign-in and organizer confirmation, the sent and accepted quote showed ₱177,000. SQL stored one fountain at 300,000 centavos. The separate two-day journey totaled ₱372,500. |
| Planning and chat | Passed | Adding a day prefilled package services. A 7 PM Manila start plus six package hours and one extra hour ended at 2 AM the next day. SQL showed seven hours and no venue row for that day. Package, venue and service previews returned to the unsent reply. Keyboard and narrow-screen controls worked. |
| Customer actions | Passed | The organizer confirmed the day. The customer opened Event details, reviewed and accepted the quotation, then saw Pay down payment. |
| Rejection and recovery | Passed | Rejected excess attendance at a selected venue, conflicting IDs and kinds, and invalid items without creating a booking. Tests also covered uncertain submission retries, stale edits, rollback and duplicate payment events. |
| Payment notices | Passed locally | The local handler received a simulated ₱35,400 capture for the accepted test quotation. A mismatched amount created no notice. A valid event and replay produced one Payment received and one Payment sent row. Two signed-in Chromium sessions displayed the correct amounts and respective roles without a manual reload. The room used notification refresh polling. |

## Scope and reproduction

- **296 API and pricing tests** across 13 suites. Run `pnpm db:test --keep-going` with `test:booking-day-price test:packages test:booking-requests test:inquiry-workflow test:booking-quotations test:quotations test:organizer-inquiries test:organizer-operations test:rls test:event-days test:notifications test:day-change-requests test:seed` against disposable PostgreSQL.
- **201 web checks** included catalog, booking, proposal status, organizer operations, notification bell, drafts, dates and input validation. The local Node build needed the repository's tsx loader for TypeScript tests.
- **24 Playwright cases** passed across the booking wizard, full flow, package service pricing, venue add-on journey, organizer catalog and venue catalog files. Run headless Chromium with one worker against a ready test room. The account sign-in limit affected repeated runs. The separate payment smoke check used a temporary local fixture. The repeatable capture and replay assertions live in [booking-quotations.test.ts](../../apps/api/tests/booking-quotations.test.ts).
- **Visual inspection** covered the storefront estimator at desktop and mobile widths. Playwright exercised the organizer sidebar at 390 px and desktop widths. Visual inspection did not cover every possible listing or viewport.
- **Build and quality checks** passed for API types, Astro checks, web build, changed-file lint and formatting, Git whitespace and the six-area impact report. The build reported a bundle size warning.
- The isolated room `room-02fb74b2f6-venue-addons` was stopped with its data preserved. Disposable PostgreSQL test containers were removed. No live payment provider, hosted deployment or realtime transport was verified.

## Implementation notes

The day API uses `venueKind` and `venueId` in the existing payload. The ordered `package_version_venues` relation owns included options. Singular fields mirror the first option for existing readers. Explicit No venue never uses that mirror to assign a venue or reduce the package price. Use valid test data with positive venue capacities. Existing bookings and old package options were not backfilled.
