# Spec: Booking Wizard, Drafts & Intake Consistency (`booking-intake`) — V1

## [Venue choices and service add-ons](booking-venue-addons/SPEC.md) · 30 December 2026

Expected guests belong to one day. Package changes preserve that count. Charge additional guests only above the package allowance. Service quantities may exceed attendance and venue capacity. The day records `venueKind` (included, separate or none) and `venueId`. Explicit none never restores a venue or reduces the package price. Package duration plus added package hours determines the end time. Each service stores its own item quantities in `event_days_services.addon_quantities`.

> **Decision (December 25, 2026):** the canvas and the old service pricing are removed completely, with no backfill, fallback or legacy support. The system is not live and holds only test data. Migration `20261225010000_remove_catalog_canvas_and_legacy_pricing` drops the columns; reset existing test databases with `pnpm db:reset`. This replaces any statement below about keeping, backfilling or auditing legacy canvas and price data.

## Objective

Align every booking intake and editing surface with two confirmed user decisions and the new service model:
1. **At-least-1-of-3 selection rule:** Customers can request **any combination of package, venue, and/or services, as long as at least 1 of the 3 is selected** (package only, venue only, services only, or any mix).
2. **Per-service `pax` and duration (Option B):** Customers and organizers can specify `requested_pax` and duration (`requested_hours` / minutes) independently on each selected service.
3. **Remove minimum-hours bug:** Shorter durations than `included_minutes` MUST be allowed; `included_minutes` (and `included_pax`) only mark where excess charges start, never minimums.

Success means the wizard, saved drafts, chat booking messages, organizer day editors, reschedule replacement selections, and manual booking days all share the same validation rules and keep selections coherent across reload and multi-day bookings.

## Tech Stack

- React (`^19.3.1`), Astro (`^7.4.1`), TypeScript (`6.0.3`)
- Zod (`^4.6.7`) in `@event-management/contracts`
- Hono (`^4.13.13`), Kysely (`^0.29.7`), PostgreSQL

## Commands

- Typecheck all workspaces: `pnpm --filter @event-management/web check && pnpm --filter @event-management/api check`
- Grouped booking API checks (Checkpoint B): `pnpm --filter @event-management/api test:booking-requests && pnpm --filter @event-management/api test:conversational-booking && pnpm --filter @event-management/api test:independent-event-days-api`
- Grouped booking web checks (Checkpoint B): `pnpm --filter @event-management/web test:booking`
- Reschedule / change requests check: `pnpm --filter @event-management/api test:day-change-requests`
- Lint: `pnpm lint`

## Project Structure

- Shared contracts:
  - `packages/contracts/src/booking-draft.ts` — `requestedDayServiceSchema` (add `requestedPax`), `requestedDaySchema`
  - `packages/contracts/src/booking-requests.ts` — `bookingDayServiceSchema` (add `requestedPax`)
- Web booking & organizer surfaces:
  - `apps/web/src/components/booking-requests/BookingWizard.tsx`
  - `apps/web/src/components/booking-requests/BookingWizardChoices.tsx` (currently enforces package + venue + ≥1 service and `hours >= baseHours`)
  - `apps/web/src/components/booking-requests/BookingWizardSchedule.tsx`
  - `apps/web/src/components/booking-requests/BookingOverview.tsx`
  - `apps/web/src/components/booking-requests/BookingRequestDisplay.tsx`
  - `apps/web/src/components/booking-requests/BookingRequestDialog.tsx`
  - `apps/web/src/components/booking-requests/manual-booking-days.ts`
  - `apps/web/src/components/workspaces/organizer/operations/InquiryDayEditor.tsx`
  - `apps/web/src/components/workspaces/organizer/operations/InquiryInlinePlanning.tsx`
  - `apps/web/src/components/workspaces/organizer/operations/InquiryPlanning.tsx`
  - `apps/web/src/components/workspaces/organizer/operations/ReplacementSelections.tsx`
- API intake, drafts, chat & display readers:
  - `apps/api/src/data/booking-requests/booking-intake.ts`
  - `apps/api/src/data/booking-requests/list-booking-event-days.ts` (read included services from `package_version_services`)
  - `apps/api/src/data/inquiries/catalog.ts` (read included services from `package_version_services`)
  - `apps/api/src/services/booking-requests/inquiry-day-actions.ts`
  - `apps/api/src/services/booking-requests/booking-chat-messages.ts`
  - `apps/api/src/services/booking-requests/inquiry-workflow-scope.ts`
  - `apps/api/src/services/booking-requests/resolve-booking-draft.ts`
  - `apps/api/src/services/booking-requests/submit-reviewed-booking-request.ts`

Intake pins the current versions of new selections and preserves versions already saved on a booking draft. Browser-only drafts retain the terms shown while editing. An explicit venue selection takes precedence over the venue pinned by the package.

## Shared Validation Rules

1. **Selection requirement (per day):** `Boolean(packageId) || Boolean(venueId) || services.length > 0`. Replace all three separate required checks in `bookingChoiceError` (`BookingWizardChoices.tsx`) and matching server draft/submit validators.
2. **Per-service inputs (Option B):**
   - `requestedPax`: optional positive integer (`1..2147483647`). Services have no guest maximum.
   - `requestedHours`: positive integer/decimal within `MAX_BOOKING_ADDON_HOURS`. **Remove the `hours < (baseHours(item) ?? 1)` floor.** Services have no time maximum.
3. **Included-service labeling:** Customer booking details (`list-booking-event-days.ts`) and organizer inquiry previews (`apps/api/src/data/inquiries/catalog.ts`) read included service IDs and package-specific guests, duration, allow flags and resolved rates from the selected package version and its pinned service versions. Confirmed days use the same pins.
4. **Note on BookingNoteField:** Note that this spec branch is based on `main` (`a153a55f`); confirm any local uncommitted helper files in active implementation worktrees before editing `BookingWizardChoices.tsx`.

## Code Style

```ts
export function hasAtLeastOneSelection(day: {
  packageId?: string | null;
  venueId?: string | null;
  services?: readonly unknown[];
}): boolean {
  return Boolean(day.packageId) || Boolean(day.venueId) || Boolean(day.services?.length);
}
```

Share one contract validator between `BookingWizardChoices.tsx`, `manual-booking-days.ts`, organizer day editors, and server submission so rules never drift across customer and organizer entry points.

## Testing Strategy

**Checkpoint B — Flows, Quotes & Search (grouped, minimal):**
Follow `/home/zxero/.codex/testing.md`.
- Run the grouped booking API suites (`test:booking-requests`, `test:conversational-booking`, `test:day-change-requests`) and web suite (`test:booking`).
- Verify in one Playwright headless Chromium (`--workers=1`) end-to-end flow:
  1. Submit **package-only**, **venue-only**, and **services-only** booking requests; verify an **empty** selection (0 of 3) is blocked with inline validation.
  2. Add a `base_excess` service with `requestedPax` differing from day `guestCount` and duration **shorter than `included_minutes`**; verify accepted, persisted across reload, and reflected accurately in organizer inquiry day editors and reschedule replacements.
  3. Request more than the included guests and hours; verify it is accepted and priced with the extra rates.
- Inspect changed wizard and organizer day editor layouts with Computer Use / Browser Use on desktop and mobile.

## Boundaries

- **Always:** Enforce at-least-1-of-3 and hard-limit checks on both client and server. Keep `requested_pax` and `requested_hours` preserved through draft save, review, submit, organizer edit, and reschedule replacement. Preserve catalog versions on existing selections and day moves.
- **Ask first:** Changing `requested_hours` DB column semantics from hours to minutes (Option B keeps existing `requested_hours` decimal and converts to minutes for comparison/pricing unless user asks to rename/replace it), or enforcing venue capacity vs day `guest_count` as a hard block.
- **Never:** Re-introduce `includedHours` as a minimum-hours block, allow 0-of-3 empty bookings through submit, or silently drop `requested_pax` in chat drafts or organizer edits.

## Success Criteria

- Package-only, venue-only, services-only, and combined multi-day requests all pass client and server validation and reload intact.
- Empty (0-of-3) selections fail cleanly on both client and server.
- Separate `requested_pax` and duration (including shorter than `included_minutes`) work across the wizard, chat drafts, organizer editors, manual booking days, and reschedule replacements.
- Included-service labels on customer booking details and organizer inquiries read from `package_version_services` on both requested and confirmed days.
- Checkpoint B booking tests, Playwright flow, and visual QA pass.

## Out of Scope (Deferred)

- **Hard concurrency availability lock on venue/service booking dates** — Feasibility review only; no reservation locking redesign.
- **Rate-only service selection rules** — Standalone services charge per unit; package inclusions use their own rate and included amount, charging allowed extras at that rate.
- **Quotation price math & sending** — Owned by [SPEC-quotations.md](SPEC-quotations.md).

## Open Questions

1. **Default values when adding a service in the wizard:** Confirm whether a newly selected service should prefill `requestedPax` from the event day's `guestCount` and `requestedHours` from the event day's schedule length (while remaining freely editable below `included_minutes`).
2. **Fractional hours input:** `event_days_services.requested_hours` is already `DECIMAL` in PostgreSQL and `packages/contracts/src/booking-requests.ts` accepts positive numbers, whereas `booking-draft.ts` currently restricts `requestedHours` to `.int()`. Confirm whether customers should be allowed decimal hours (e.g., `1.5` hours = `90` minutes) across drafts and wizard, or whole hours only.
