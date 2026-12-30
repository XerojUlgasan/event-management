# Spec: Quotations, Pricing & History Preservation (`quotations`) — V1

## [Venue choices and service add-ons](booking-venue-addons/SPEC.md) · 30 December 2026

A selected included venue and an explicit No venue both retain the full package price. Only a separate venue adds base and overtime charges. Item lines use the selected service’s version, add-on ID, quantity and unit price. Bundled services can add excess pax, hours and items without charging a second base. Service quantities never change guest attendance.

## Catalog versions

A quotation draft uses the day’s pinned package, service, and venue versions. Agreed catalog lines carry forward when the selection versions and relevant quantities still match. Sent quotations keep their stored line amounts.

In the day editor, **Use latest version** updates one eligible selection and clears that day’s draft section. Re-pinning a package also drops choices for removed add-ons. The next draft uses the new pinned terms.

## Quote line pricing

Ticket #212 uses `priceBookingDay` for each day's quote defaults. A catalog listing can yield a base line and separate guest, hour, item, or overtime lines. Each quote line stores `part`, `addonId`, `quantity`, `unitPriceMinor`, and `fixedPriceMinor` (the line amount). Extra amounts use a whole quantity multiplied by the rate. Hourly service bases preserve the calculator's centavo rounding and store quantity to four decimal places. The extra lines can be edited or removed independently for each day.

The package's own venue and included service bases add no lines. A separate venue without an overtime rate returns `unpricedVenueExcessMinutes` in preparation so the organizer can see the excess time. Delivery freezes the stored line fields. The migration backfills existing quotes with their original line amounts and a quantity of one. An unchanged selection on a moved day carries the agreed lines, including quotes that previously bundled extras into one line.

The sections below record the earlier pricing implementation.

> **Decision (December 25, 2026):** the canvas and the old service pricing are removed completely, with no backfill, fallback or legacy support. The system is not live and holds only test data. Migration `20261225010000_remove_catalog_canvas_and_legacy_pricing` drops the columns; reset existing test databases with `pnpm db:reset`. This replaces any statement below about keeping, backfilling or auditing legacy canvas and price data.

## Objective

Update quotation calculation, draft revision hashing, and send checks so they read included services from `package_version_services`, resolve each package’s included guests, duration and extra rates, and calculate excess charges from per-service selections, and leave all previously sent and confirmed quotation snapshots immutable.

## Tech Stack

- Node.js, TypeScript (`6.0.3`), Hono (`^4.13.13`), Kysely (`^0.29.7`), PostgreSQL
- Zod (`^4.6.7`) in `@event-management/contracts`
- Shared pricing helper from `catalog-data` (`packages/contracts/src/catalog-service-terms.ts`)

## Commands

- Typecheck: `pnpm --filter @event-management/api check && pnpm --filter @event-management/web check`
- Grouped quotation tests (Checkpoint B): `pnpm --filter @event-management/api test:quotations && pnpm --filter @event-management/api test:booking-quotations`
- Proposal status web check: `pnpm --filter @event-management/web test:proposal-status`
- Lint: `pnpm lint`

## Project Structure

- `apps/api/src/services/quotations/daily-quotation.ts` — `dailyBasis` (currently parses `pkg.canvas` via `canvasServiceIds` at lines 107–109, builds scope/pricing hashes at lines 166–209)
- `apps/api/src/services/quotations/quotation-pricing.ts` — pricing helpers
- `apps/api/src/services/quotations/prepare-quotation.ts` — draft preparation
- `apps/api/src/services/quotations/save-inquiry-quotation-draft.ts` — draft persistence
- `apps/api/src/services/quotations/send-quotation.ts` — pre-send checks & immutable snapshot freeze
- `apps/api/src/services/quotations/booking-quotation.ts` — booking-level quotation orchestration
- `apps/api/src/data/quotations/find-quotation.ts` — `quotationItemAmount` & `mapQuotationItem`
- `packages/contracts/src/quotations.ts` — quotation item schemas & snapshot types
- `apps/api/src/services/organizers/inquiry-confirmation.ts` — confirmation flow (read-only boundary check for down payment / history)

## Pricing & Snapshot Rules

1. **Inclusion lookup (no double-charging):** Load `package_version_services` rows for the selected package. Included service bases are covered; extras use the package’s included guests, duration, allow flags and resolved rates. Follow the pinned service configuration when selected, otherwise use only the package’s own settings.
2. **Service line pricing (delegated to shared `catalog-data` helper):**
   - For `pricing_mode === "fixed"`: charge `base_price_minor`.
   - For `pricing_mode === "base_excess"`: use `pax = sel.requested_pax ?? day.guest_count` and `minutes = sel.requested_hours !== null ? Math.round(Number(sel.requested_hours) * 60) : null`. Compute:
     `total = base_price_minor + max(0, pax - included_pax) * extra_pax_rate_minor + ceil(max(0, minutes - included_minutes) / 60) * extra_hour_rate_minor`
     (applying each excess term only when its `included_*` is non-null).
   - For `pricing_mode === "rate"`: charge standalone requested units at the rate; for an included service, charge only allowed units above the package’s included amount at its own rate.
   - Store the computed line amount and full breakdown (`pricingMode`, `basePriceMinor`, `pax`, `minutes`, `includedPax`, `includedMinutes`, `extraPax`, `extraHours`, `extraPaxRateMinor`, `extraHourRateMinor`) inside the existing quotation item / `day_snapshot` structure.
3. **Stale-draft hash updates:**
   - Include `s.requested_pax` in `scopeRevision`.
   - Include `pkg.contents`, `pkg.duration_minutes`, `pkg.default_down_payment_minor`, `pkg.venue_id`, `pkg.venue_is_optional`, and the new `services` pricing columns (`pricing_mode`, `base_price_minor`, `included_pax`, `included_minutes`, `extra_pax_rate_minor`, `extra_hour_rate_minor`) in `pricingRevision`.
4. **Package default down payment:** Optionally prefill draft `down_payment_minor` from `pkg.default_down_payment_minor` when creating a fresh draft if the organizer has not overridden it. Do not change send/confirmation payment gates.
5. **Immutable history:** Never rewrite or recalculate `sent` or `superseded` quotations, `event_days_quotations.day_snapshot`, or `event_days_quotations_items` rows created before this change. `mapQuotationItem` MUST continue reading legacy hourly/fixed rows cleanly.

## Code Style

Keep money arithmetic strictly in `BigInt` centavos inside server pricing functions, matching `find-quotation.ts` lines 48–52:

```ts
const total =
  BigInt(basePriceMinor) +
  BigInt(extraPax) * BigInt(extraPaxRateMinor ?? 0) +
  BigInt(extraHours) * BigInt(extraHourRateMinor ?? 0);

return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
```

## Testing Strategy

**Checkpoint B — Flows, Quotes & Search (grouped, minimal):**
Follow `/home/zxero/.codex/testing.md` (API + DB read-back verification).
- Run `test:quotations` and `test:booking-quotations` extended with one grouped scenario covering:
  1. Package containing a linked service in `package_version_services`: selecting that same service on the event day does **not** double-charge it.
  2. Dual `base_excess` service with `requested_pax` override and partial extra minutes (e.g., 10 extra pax + 15 extra minutes → 10 extra pax + 1 extra started hour).
  3. Shorter-than-included service charges `base_price_minor` with zero excess.
  4. A request above the included guests or time is priced with the extra rates; services have no maximum.
  5. Editing the catalog leaves the existing draft revision intact. Using the latest version changes the day’s revision and the next draft uses the new terms.
  6. Pre-existing sent/confirmed quotation snapshot reads back with its original total unchanged.

## Boundaries

- **Always:** Keep line totals server-calculated (never trust client totals). Keep `sent` / `superseded` snapshots immutable. Check `hasActiveQuotationManager` and organizer scoping before draft/send writes.
- **Ask first:** Automatically adding venue overtime fees to quote line items, altering `down_payment_minor` rules for multi-day quotes, or enabling `pricing_mode = 'rate'`.
- **Never:** Delete or backfill-overwrite historical quotation snapshots, or bypass stale-draft revision checks.

## Success Criteria

- Zero active reads of `pkg.canvas` remain in `daily-quotation.ts`.
- Included services in `package_version_services` are never double-charged.
- `base_excess` totals match `catalog-data` exactly.
- `scopeRevision` and `pricingRevision` detect changes to day choices and catalog version pins.
- Existing sent and confirmed quotes display identical historical totals after deployment.
- Checkpoint B quotation tests pass with DB read-back evidence.

## Out of Scope (Deferred)

- **Payment collection & proof-of-receipt confirmation gate** — Confirmation still requires existing accepted-quote + organizer checks.
- **Automatic multi-day deposit aggregation rules** — Organizer edits `down_payment_minor` explicitly on the quote.
- **`rate` pricing mode billing** — Charges per guest or hour; included services charge only permitted extras above their included amount.

## Open Questions

1. **Venue overtime in V1 quotes:** Should `venues.included_minutes` and `venues.overtime_rate_minor` automatically calculate an overtime fee on quotes when day duration exceeds `included_minutes`, or remain organizer-editable reference terms only for V1?
2. **Stored breakdown columns vs JSON snapshot:** Confirm whether pax/excess breakdown should live inside existing `event_days_quotations.day_snapshot` JSONB (minimal schema delta) or add new columns to `event_days_quotations_items`.
