# SALIKHA · Venue capacity, guest counts and add-ons

**Status:** Approved · Product decisions recorded 30 December 2026
**Author:** Codex · **Date:** 2026-12-30 · **Reviewers:** Product owner, engineering and QA
**Baseline:** event_management_v2 at `97618ada` · [Implementation plan](PLAN.md)

## Context

A customer expects 60 guests. The package includes 50 and offers two venues. The customer should see why the 50-seat venue is unavailable, select the 80-seat venue or **No venue**, and see the charge for 10 extra guests. Ordering 80 meals must leave attendance at 60.

Today the package stores a single venue. Some queries restore it when the day has no venue. Changing packages can rewrite attendance. The package estimate handoff clears service choices, and the database cannot store a service item as a quotation line. See the [source map](PLAN.md#source-map).

**Success** means zero invalid venue selections saved, zero silently changed guest counts, and identical quantities and centavo totals from estimate through an unadjusted quotation. The comparison uses the same dates, choices and catalog terms.

**Flow** · Organizer sets capacity, packages and services → customer enters expected guests per day → chooses package and venue → adjusts extras → reviews estimate → submits inquiry → organizer edits or confirms days → customer reviews the quotation.

## Functional Requirements

### Catalog setup

- FR-1: Every venue MUST have a positive whole-number guest capacity. Validate in the editor, API and database.
- FR-2: A package MUST support zero or more distinct included venue options from the same organizer. A venue MUST fit the package's included guests. Disable smaller venues and explain the difference. Recheck every link when either value changes. Reject an incompatible edit and identify the affected packages or venues.
- FR-3: The service editor MUST use **Overview | Inclusions | Exclusions | Add-ons**, with counts like the package editor. Overview owns pricing mode, base price or unit rate, and included quantities. Reuse ordered item and note inclusions and text exclusions. Show them in the service preview.
- FR-4: The Add-ons tab MUST support named, priced items and expose applicable excess pax and hour rates. Keep one price per charge. Fixed services offer custom items. Base + excess can offer both excess units. Rate-only services use the existing unit rate once. Honor package-specific terms for included services.

### Attendance and one venue per day

- FR-5: The inquiry MUST ask for expected guests per day. Preserve the entered number across package changes and edits, even below the included quantity. Never derive attendance from service quantities. Allow incomplete drafts. Require a positive whole number at submission.
- FR-6: Package guest extras MUST equal `max(0, expected − included)`. Above the allowance, show included count, excess count and price before submission. Below it, show that the full base price still applies. At equality, show no excess warning. The guest stepper edits the same attendance value. Merely rendering zero extras MUST NOT increase attendance.
- FR-7: A day MUST have at most one venue. Show included options, **No venue**, and the existing separate venue path. For a package, require capacity of at least `max(expected, included + package guest extras)`. Without a package, use expected guests. Gray out failing options with a visible reason. Apply the same rule server-side.
- FR-8: The guest stepper MUST stop at `capacity − included` extra guests for a valid selected venue. If direct attendance entry invalidates the venue, keep the entered number, clear the invalid selection and explain why. Require a new choice when alternatives fit. If none fit, select and highlight **No venue**. Never silently choose a different venue.
- FR-9: **No venue** MUST persist as an explicit choice. It never reduces the package price and adds no venue fee or overtime. An included option also adds no venue fee. A separate venue keeps its own full price and overtime. Selecting an included option through another picker MUST NOT create a separate charge.
- FR-10: Search, customer review, organizer Planning, overview and admin filters MUST use the selected venue consistently. Search MAY show a package without a fitting venue with an explicit explanation. Never advertise an undersized venue as available. A day with no venue MUST NOT match any venue filter.

### Services, estimates and quotations

- FR-11: Each service MUST keep independent requested pax and hours, subject to its effective terms. Service pax MUST be allowed to exceed venue capacity. Included services start at their allowances. A separate pax-priced service SHOULD prefill from attendance. Preserve manual edits. Service hours affect only that service.
- FR-12: **Optional add-ons** MUST group rows under the package or service name, including when only services offer extras. Show label, unit (Pax, Hour, Item), allowance where relevant, rate, quantity controls and subtotal. Show base, extras and estimated total. Recalculate on every valid edit.
- FR-13: **Inquire with this estimate** MUST transfer the venue choice, expected guests, package extras and each service's quantities and items through sign-in, draft, review, submission, reopen and organizer edits. Keep selections scoped to their day and owner. Never clear an unchanged service's items during handoff.
- FR-14: Organizer **Add day** and **Edit day** MUST offer the same venue, guest and extra controls as the wizard. Populate included services and available venues from the package. For a single fitting option, prefill it on first package selection. For multiple fitting options, prompt for one. Preserve an explicit No venue on reopen. Keep cards aligned at the top with warnings below their own card.
- FR-15: For a package day, the editor MUST compute read-only end date and time from start plus package duration and package extra hours. Remove manual duration presets and end-time entry for that case. Recompute across midnight. Keep existing scheduling behavior without a package.
- FR-16: The shared calculator and server MUST include every selected service item in estimates and quotations. Calculate quantity × unit price once per owner and item. Included service base is zero. Apply excess rates only above that service's allowances. A standalone rate-only service charges its requested units once.
- FR-17: Quotation save, reload, revision and customer review MUST preserve each line's owner, unit, quantity, rate and amount. Aggregate eligible days once using the existing quotation lifecycle. Preserve explicit organizer adjustments separately.

## Non-Functional Requirements

- NFR-1 · Integrity. Server resolves organizer ownership, option membership, rates, allowed units and version references. Invalid requests write zero partial rows. Use integer minor units and existing bounded quantity and arithmetic checks.
- NFR-2 · Accessibility. Every disabled venue has a readable reason independent of color. All active controls work by keyboard and identify their owner. At 390 and 1440 CSS pixels, no clipped totals, controls or overlapping warnings.
- NFR-3 · Reliability. Reopening a saved day or retrying an interrupted save produces one set of selections. A quantity edit using loaded catalog data requires zero network requests for calculation.

## Acceptance Criteria

### AC-1: Venue validation (FR-1, FR-2, NFR-1)
Given capacities blank, 0, −1, 1.5, 90 and 100, when the organizer saves venues, then only 90 and 100 pass. Given a package including 100, when choosing venues, then 90 is disabled and 100 is available. Raising inclusion to 101 or reducing linked capacity to 99 blocks save. Direct API writes must fail too.

### AC-2: Attendance and capacity (FR-5, FR-6, FR-7, FR-8)
Given 50 included, ₱650 per extra and capacities 50 and 80, when expected guests are 60, then disable 50, allow 80 and warn “50 included · 10 extra × ₱650 = ₱6,500.” Selecting 80 leaves room for 20 more. At 80 the plus control stops. Typing 81 keeps 81 and selects No venue.

### AC-3: Switching packages (FR-5, FR-6, FR-8, FR-14)
Given 60 expected and 50 included, when the customer or organizer switches to 100 included, then attendance remains 60, extra charge becomes zero and the full new base applies. When switching back, then 10 extras return. An invalidated venue requires reselection if another fits.

### AC-4: No venue survives reload (FR-7, FR-9, FR-10, FR-13)
Given a ₱150,000 package with a fitting venue, when the customer explicitly chooses No venue and submits, then the base stays ₱150,000. Reload both roles and inspect overview and filters. No venue ID, old venue label, fee or overtime returns. Repeat with no option large enough.

### AC-5: Venue billing (FR-7, FR-9, FR-10)
Given two fitting options, when the customer picks the second, then only that venue appears and neither is billed separately. When replaced with a separate ₱10,000 venue plus one ₱500 overtime hour, then a ₱150,000 package totals ₱160,500 before other extras. Switching to No venue restores ₱150,000.

### AC-6: Service editor (FR-3, FR-4, FR-11)
Given a service with an inclusion, exclusion and custom item, when the organizer saves and reopens it, then values, order, counts and preview agree. Verify fixed, rate-only, both base excess rates together and a package-specific override. No second rate field bills the same unit.

### AC-7: More meals than seats (FR-5, FR-11, FR-12, FR-16)
Given 50 attending, a 50-seat venue, 50 included package guests and 50 included meals, when the customer orders 80 meals at ₱500 per extra, then catering adds ₱15,000, package guest extras remain zero and the venue stays valid. A standalone ₱500 per-pax service for 80 instead costs ₱40,000.

### AC-8: One estimate through quotation (FR-4, FR-12, FR-13, FR-16, FR-17, NFR-3)
Given a venue for 120 and the selections below, when a signed-out customer signs in, submits and the organizer sends an unadjusted quote, then every step including customer review shows the same breakdown. Repeat after a draft reload and revision. Removing only the fountain reduces the total to ₱174,000.

| Owner | Charge | Calculation | Amount |
|---|---|---:|---:|
| Wedding package | Base including 100 guests | 1 × ₱150,000 | ₱150,000 |
| Wedding package | Additional guests | 20 × ₱650 | ₱13,000 |
| Catering | Additional servings, 120 requested, 100 included | 20 × ₱500 | ₱10,000 |
| Catering | Chocolate fountain | 1 × ₱3,000 | ₱3,000 |
| Photo booth | Extra hour | 1 × ₱1,000 | ₱1,000 |
| **Total** | | | **₱177,000** |

### AC-9: Organizer scheduling (FR-14, FR-15, NFR-2)
Given a six-hour package with one fitting venue and included services, when an organizer starts at 7 PM Manila time and adds one package hour, then the end shows 2 AM next day. Adding one service hour leaves it unchanged. Reopen the day and check all cards and controls at both widths.

### AC-10: Multiple days and service-only extras (FR-11, FR-12, FR-13, FR-16, FR-17)
Given a package without its own extras and two services with identically named items, when the customer selects different quantities on two days, then each item appears under the right service and day. Changing one leaves the others unchanged. Repeat with a service-only inquiry. No venue alone does not count as a catalog selection.

### AC-11: Reject and recover (FR-2, FR-7, FR-13, FR-16, NFR-1, NFR-3)
Given an invalid venue, duplicate item, foreign organizer ID, stale selection or forged rate, when a client submits, then reject the invalid choice without partial writes. Correct and retry. Verify one saved selection and server-calculated totals.

### AC-12: Accessible feedback (FR-6, FR-7, FR-12, FR-14, NFR-2, NFR-3)
Given keyboard-only use, when editing guests, venue and service quantities, then focus remains usable, disabled reasons and updated totals are readable and local repricing makes no request. Verify both viewport sizes.

## Edge Cases

- EC-1: An unresolved venue choice in a draft differs from explicit No venue. Prompt on submission if a choice is still required. Clearing venue data must clear old overtime.
- EC-2: If an excess rate is missing, never display a fabricated free extra. Preserve existing unavailable or unpriced handling. Flag the missing rate before quoting. Do not bypass a service's disabled extras.
- EC-3: If a package or service changes, recompute matches by owner and ID. Show removed or invalid selections before continuing. Never transfer quantities to a different service with a matching label.
- EC-4: If saving times out, retain inputs and reload persisted state before retry. If a database write fails, roll back the whole change. Never charge a stale selection twice.
- EC-5: Applying shared choices across dates must revalidate each date. Preserve the wizard's per-day item behavior. Display what will be replaced. Do not multiply a one-day item merely because another date was added.

## API Contracts

Proposed changes to existing payloads. Keep the current route envelopes, access checks and unrelated fields. The same day rules apply to draft updates, organizer mutations, customer changes and reviewed submissions.

```ts
type VenueChoice =
  | { kind: "none" }
  | { kind: "included", venueId: string }
  | { kind: "separate", venueId: string, venueMinutes?: number }

interface AddonDefinition {
  id: string
  label: string
  unit: "guest" | "hour" | "item"
  priceMinor: number
}
interface ItemChoice { addonId: string, quantity: number }
interface ServiceChoice {
  serviceId: string
  requestedPax?: number
  requestedHours?: number
  addonQuantities?: ItemChoice[]
}
interface DaySelection {
  guestCount: number
  packageId?: string
  venueChoice: VenueChoice
  packageAddons: ItemChoice[]
  services: ServiceChoice[]
}
```

- **Catalog** returns package venue options with ID, version, name and capacity. Return service contents, custom items and effective pricing terms. Map internal guest units to Pax for display. Stable IDs are scoped by owner. Package quantities accept hours and items. Service item quantities accept items only.
- **POST /v1/booking-requests** uses these fields within each `requestedDays[]` entry. Replace ambiguous venue inputs with one choice. Draft omission means incomplete or unchanged according to the existing patch operation. Successful creation returns HTTP 201 with `{ bookingRequest }`. Read back the selection on day detail.
- **GET /v1/booking-requests/{id}/quotations** exposes service item lines with service ID, add-on ID, part, quantity, unit price and line total. Keep existing quotation and payment response envelopes.
- **Failures** use the existing error envelope with `error` and applicable field or resource details. Return 400 for invalid choices, 409 for an unavailable or stale selection and existing access errors for denied requests. Never trust submitted rates for catalog extras.

## Data Models

Proposed storage. Keep the existing versioned catalog. Put relationships in constrained rows and small ordered lists in validated JSONB.

| Field or relation | Type | Constraints and purpose |
|---|---|---|
| Venue version maximum guests | Positive integer, required | Apply to every venue write and seed |
| `package_version_venues` | Join rows | Unique package version and venue, organizer-scoped venue version, stable order. Replaces singular venue and optional flag |
| `package_versions.addons` | Existing JSONB array | Stable ID, label, unit, price in minor units. One guest and one hour definition at most |
| `service_versions.contents` and `addons` | JSONB object and array | Ordered inclusions/exclusions and custom item definitions. Reuse pricing fields and package service overrides for pax and hours |
| `event_days` plus `event_days_venue` | Attendance and choice kind plus zero or one venue row | None has no row. Included and separate have one pinned venue. Only separate stores billable overtime. Incomplete draft can omit choice |
| `event_days_package` | Existing quantities | No second guest quantity. Derive from attendance |
| `event_days_services` | Requested pax, hours and JSONB item quantities | Unique per day and service. Omit zero choices. Reject unknown or duplicate IDs |
| `event_days_quotations_items` | Existing line columns with revised SQL checks | Permit service item plus add-on ID. Keep existing package, venue, fee and discount rules. Use the existing quotation ID mapping |

## Out of Scope

- OS-1: Historical test bookings need no conversion or preservation project. Use valid fresh fixtures. This does not authorize deleting shared data or removing normal quote history protections.
- OS-2: No venue discount, substitute venue credit, service-to-attendance multiplier or new pricing mode.
- OS-3: No new date availability policy, checkout provider changes or automatic redefinition of who confirms a day. See the [adjacent event work](PLAN.md#adjacent-event-work) for the earlier preview, confirmation and notification requests.
