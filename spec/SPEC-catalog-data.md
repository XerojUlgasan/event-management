# Spec: Catalog Data & Pricing (`catalog-data`) — V1

## [Venue choices and service add-ons](booking-venue-addons/SPEC.md) · 30 December 2026

Each package version lists its included venue options in `package_version_venues`, ordered by `sort_order`. Each row pins a version belonging to the same organizer. The first venue is mirrored on the package version for existing readers. Only the selected day venue determines billing. Venue capacity is a required positive integer and must cover package attendance. A service version owns its inclusions, exclusions and named item add-ons. Structured pricing fields supply hour and pax rates.

> **Decision (December 25, 2026):** the canvas and the old service pricing are removed completely, with no backfill, fallback or legacy support. The system is not live and holds only test data. Migration `20261225010000_remove_catalog_canvas_and_legacy_pricing` drops the columns; reset existing test databases with `pnpm db:reset`. This replaces any statement below about keeping, backfilling or auditing legacy canvas and price data.

## Catalog versions

Catalog saves create a complete package, service, or venue version and update the listing’s current version in the same transaction. The listing keeps its identity, slug, media, and lifecycle timestamps. Catalog pages read the current version.

A package version pins its venue options and the service versions used by `package_version_services`. Each included service either follows its pinned service version’s standalone configuration or uses its own complete pricing settings, without falling back to the service. Saving a package preserves its service pins until the organizer explicitly updates them. New inclusions use the latest service version. A rate-only service requires its own settings. Saving a service prompts confirmation listing current non-archived packages that follow it; a changed list requires confirmation again, unless no package follows the service anymore.

Packages and services can be soft-deleted when no booking, quotation, or other catalog item’s version references them. Venues use archive as their removal action. Archived items and old versions continue to resolve for existing selections.

Organizer catalog managers archive or delete packages and services under `/v1/admin/organizer-catalog/{packages|services}/{id}` and archive venues under `/v1/admin/venues/{id}/archive`. Archive is `POST` to the listing’s `/archive` path. Deletion is `DELETE` on the listing path. These operations use the same organizer membership and listing scope as catalog updates.

Catalog versioning requires an empty test database at cutover. Migration `20261228120000_catalog_versions` adds version tables and mandatory day pins. Reset only the authorized local database. The seeds create version 1 for each listing.

## Objective

Replace ad-hoc canvas-coupled catalog storage with typed database columns on `packages`, `services`, and `venues`, add `event_days_services.requested_pax` (Option B) so every selected service carries its own headcount and duration, and establish one shared, server-authoritative pricing contract.

Success means:
- All three catalog version tables hold the structured fields and constraints while preserving existing IDs, organizer ownership, slugs, publishing/archiving timestamps, media references, and private/custom package ownership.
- Services support `fixed`, `base_excess`, and per-unit `rate` pricing with applicable thresholds, with no service maximums.
- `package_version_services` stores each package’s service-specific included guests and minutes, extra permissions and rates. `package_versions.contents` stores items, notes, and exclusions.
- `event_days_services.requested_pax` persists per-service headcount and is copied on reschedule by `move-event-day.ts`.
- No legacy canvas backfill is required; test databases may be reset.

## Tech Stack

- PostgreSQL with Prisma (`prisma` `7.10.1`) and Kysely (`kysely` `^0.29.7`, `kysely-codegen` `^0.20.0`)
- TypeScript (`6.0.3`), Node.js with `tsx` (`^4.23.15`)
- Zod (`^4.6.7`) in `@event-management/contracts`
- Monorepo managed by `pnpm@11.21.0`

## Commands

- Validate Prisma schema: `pnpm db:validate`
- Run migrations (local dev): `pnpm db:migrate`
- Deploy migrations: `pnpm db:deploy`
- Regenerate Prisma & Kysely types: `pnpm db:generate`
- Check DB schema sync: `pnpm db:check`
- Typecheck API: `pnpm --filter @event-management/api check`
- Grouped catalog data tests (Checkpoint A): `pnpm --filter @event-management/api test:packages`
- Event days / reschedule test (Checkpoint A): `pnpm --filter @event-management/api test:event-days`
- Lint: `pnpm lint`

## Project Structure

- `apps/api/prisma/schema.prisma` — `Package`, `Service`, `Venue`, `EventDayService` models and `PricingMode` enum
- `apps/api/prisma/migrations/` — forward SQL migrations, CHECK constraints, organizer-scoped FKs, backfill SQL
- `apps/api/src/db/types.ts` — generated Kysely DB types
- `packages/contracts/src/catalog-service-terms.ts` — shared pricing, `package_versions.contents`, `venue_versions.house_rules`, and unit enums/schemas
- `packages/contracts/src/catalog.ts` — shared DTO types (`CatalogPackage`, service/venue content types)
- `packages/contracts/src/money.ts` — `pesosToCentavos` / `centavosToPesos` helpers
- `apps/api/src/services/event-days/move-event-day.ts` — reschedule copy SQL for `event_days_services`
- `apps/api/src/services/packages/` & `apps/api/src/services/services/` & `apps/api/src/services/venues/` — catalog persistence & cross-entity validation
- `apps/api/src/db/seed/` — rollout/curated catalog seeders

## Schema Contract

### 1. Package version fields

| Column | Type | Nullable | Rules / Purpose |
| --- | --- | --- | --- |
| `duration_minutes` | `INTEGER` | yes | Positive (`> 0`) when set. Example: `240` = 4 hours. |
| `default_down_payment_minor` | `BIGINT` | yes | Centavos (`>= 0`). `0` means no default down payment. |
| `venue_id` | `UUID` | yes | Identity of the venue pinned by the same-organizer `venue_version_id` foreign key. |
| `venue_is_optional` | `BOOLEAN` | no (default `false`) | Whether linked venue is optional. Must be `false` when `venue_id IS NULL`. |
| `contents` | `JSONB` | no (default `'{"inclusions":[],"exclusions":[]}'`) | Ordered inclusions + exclusions validated by Zod and DB shape check. |

`package_versions.contents` shape:
```json
{
  "inclusions": [
    { "type": "item", "name": "Banquet chairs", "quantity": 100, "unit": "item" },
    { "type": "note", "text": "Welcome drinks on arrival" }
  ],
  "exclusions": ["Fireworks", "Corkage", "Overtime"]
}
```
- Allowed item inclusion `unit` values: `pax | hour | item | team | event`.
- Whole positive integers for count units (`pax`, `item`, `team`, `event`); positive finite decimal allowed for `hour` (e.g. `1.5`).
- `package_version_services` links a service to a package owned by the same organizer. Each row selects standalone or own settings, including pricing mode, price, included guests and minutes, extra permissions and rates, and sort order. Own rate-only settings require an included amount and charge allowed extras at their own rate. Service deletion and archival guards use these rows.

### 2. Service version fields

| Column | Type | Nullable | Rules / Purpose |
| --- | --- | --- | --- |
| `category` | `TEXT` | yes (during backfill) | Controlled category slug (e.g. `catering`, `hosting`, `photography`, etc.). |
| `provider_type` | `TEXT` | no (default `'in_house'`) | `CHECK (provider_type IN ('in_house', 'supplier'))`. |
| `available_quantity` | `INTEGER` | yes | Positive (`> 0`) when set. |
| `available_unit` | `TEXT` | yes | Required when `available_quantity` is set (e.g. `team`, `unit`). |
| `minimum_lead_days` | `INTEGER` | no (default `0`) | Non-negative (`>= 0`). |
| `pricing_mode` | `ServicePricingMode` enum | no | `'fixed' \| 'base_excess' \| 'rate'`. Rate mode charges by guest or hour. |
| `base_price_minor` | `BIGINT` | no | Centavos (`>= 0`). Fixed price or base charge. |
| `included_pax` | `INTEGER` | yes | Positive when set. Excess-pax start threshold only (NOT a minimum). |
| `included_minutes` | `INTEGER` | yes | Positive when set. Excess-time start threshold only (NOT a minimum). |
| `extra_pax_rate_minor` | `BIGINT` | yes | Centavos (`>= 0`). Charge per pax above `included_pax`. |
| `extra_hour_rate_minor` | `BIGINT` | yes | Centavos (`>= 0`). Charge per started hour above `included_minutes`. |

### 3. Venue version fields

| Column | Type | Nullable | Rules / Purpose |
| --- | --- | --- | --- |
| `included_minutes` | `INTEGER` | yes | Positive when set. Venue time covered by base price. |
| `overtime_rate_minor` | `BIGINT` | yes | Centavos (`>= 0`) per overtime hour. |
| `setup_minutes` | `INTEGER` | yes | Non-negative (`>= 0`) buffer before event. |
| `cleanup_minutes` | `INTEGER` | yes | Non-negative (`>= 0`) buffer after event. |
| `house_rules` | `JSONB` | no (default `'[]'`) | Ordered `{ "title": string, "rule": string }[]`. |

### 4. `event_days_services` (Option B — 4th table change)

| Column | Type | Nullable | Rules / Purpose |
| --- | --- | --- | --- |
| `requested_pax` | `INTEGER` | yes | Positive (`> 0`) when set. Overrides event day `guest_count` for this service selection. |

- `apps/api/src/services/event-days/move-event-day.ts` (lines 39–41) MUST include `requested_pax` in the `INSERT ... SELECT` copy when rescheduling a day.

## Code Style

Example base-plus-excess calculation helper placed in `packages/contracts/src/catalog-service-terms.ts`:

```ts
export function calculateBaseExcessTotalMinor(input: {
  basePriceMinor: bigint;
  pax: number | null;
  minutes: number | null;
  includedPax: number | null;
  includedMinutes: number | null;
  extraPaxRateMinor: bigint | null;
  extraHourRateMinor: bigint | null;
}): { ok: true; totalMinor: bigint; extraPax: number; extraHours: number } | { ok: false; reason: "missing_rate" } {
  const extraPax =
    input.includedPax !== null && input.pax !== null
      ? Math.max(0, input.pax - input.includedPax)
      : 0;
  const extraMinutes =
    input.includedMinutes !== null && input.minutes !== null
      ? Math.max(0, input.minutes - input.includedMinutes)
      : 0;
  const extraHours = Math.ceil(extraMinutes / 60);

  if (extraPax > 0 && input.extraPaxRateMinor === null)
    return { ok: false, reason: "missing_rate" };
  if (extraHours > 0 && input.extraHourRateMinor === null)
    return { ok: false, reason: "missing_rate" };

  const totalMinor =
    input.basePriceMinor +
    BigInt(extraPax) * (input.extraPaxRateMinor ?? 0n) +
    BigInt(extraHours) * (input.extraHourRateMinor ?? 0n);

  return { ok: true, totalMinor, extraPax, extraHours };
}
```

Conventions:
- New money columns end in `_minor` and store integer centavos (`BIGINT`). Use `BigInt` for arithmetic to avoid floating-point drift; validate JS safe integer bounds on JSON serialization.
- Enforce organizer scoping via composite foreign keys `(organizer_id, <fk>)` wherever PostgreSQL supports it.
- Keep `included_*` as excess-charge thresholds only; never treat them as minimums.
- Rate-mode services can be included with the applicable included amount.

## Testing Strategy

**Checkpoint A — Data & Pricing (grouped, minimal):**
Follow `/home/zxero/.codex/testing.md` (API + DB read-back verification against the exact test database/tenant).
- Extend the existing migration/package test suite (`pnpm --filter @event-management/api test:packages`) with **one grouped test** covering:
  1. Persist and reload package-specific service terms without legacy backfill.
  2. DB constraints: composite organizer-scoped `packages.venue_id` FK rejects cross-organizer venue; rate pricing accepted with an applicable included amount; `event_days_services.requested_pax > 0`.
  3. Calculation table cases: shorter/smaller than included charges `base_price_minor`; `NULL` included adds zero excess; 10 extra pax + 15 extra minutes bills `10 * extra_pax_rate_minor + 1 * extra_hour_rate_minor`; services have no guest or time maximum.
- Extend `test:event-days` with one assertion that `moveEventDayService` copies `requested_pax` to the replacement day.
- Do not add separate per-column or per-helper micro-test files.

## Boundaries

- **Always:** Keep existing IDs, slugs, RLS policies, media FKs, and custom/private package fields intact. Use integer centavos for every `*_minor` column. Validate same-organizer `service_id` entries on every `package_version_services` write. Run `pnpm db:validate && pnpm db:generate && pnpm db:check` after schema changes.
- **Ask first:** Dropping legacy columns (`services.hourly_rate_pesos`, `services.fixed_price_pesos`, `services.included_hours`, or `canvas`), or changing `packages.price` / `venues.fixed_price_pesos` from whole pesos to centavos.
- **Never:** Modify already-applied migrations, bypass RLS or organizer scoping, allow cross-organizer service/venue links in `packages`, or silently coerce `rate` mode rows into `fixed`/`base_excess`.

## Success Criteria

- `packages`, `services`, `venues`, and `event_days_services.requested_pax` match the schema contract above and pass `pnpm db:validate`, `pnpm db:check`, and `pnpm --filter @event-management/api check`.
- Calculation matches the confirmed formula across all edge cases (`NULL` included, under-included, both excesses active).
- `package_version_services` preserves package-specific terms and organizer ownership.
- `move-event-day.ts` copies `requested_pax` without altering confirmation evidence on the source day.
- Checkpoint A tests pass against the real test database with read-back verification.

## Out of Scope (Deferred)

- **Converting existing whole-peso columns** (`packages.price`, `venues.fixed_price_pesos`) to centavos — Kept as-is per confirmed schema.
- **DB-level exclusion constraints for venue buffer overlap** — `setup_minutes` / `cleanup_minutes` are stored for feasibility review only.
- **Payment/down-payment collection tables** — `default_down_payment_minor` is catalog metadata only.

## Open Questions

- **Seeded `category` enum/list:** Should `service_versions.category` be constrained by a fixed allow-list in SQL or validated as a curated Zod list so new categories don't require migrations?
