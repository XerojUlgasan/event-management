# Spec: Catalog Data & Dual-Limit Pricing (`catalog-data`) — V1

> **Decision (December 25, 2026):** the canvas and the old service pricing are removed completely, with no backfill, fallback or legacy support. The system is not live and holds only test data. Migration `20261225010000_remove_catalog_canvas_and_legacy_pricing` drops the columns; reset existing test databases with `pnpm db:reset`. This replaces any statement below about keeping, backfilling or auditing legacy canvas and price data.

## Objective

Replace ad-hoc canvas-coupled catalog storage with typed database columns on `packages`, `services`, and `venues`, add `event_days_services.requested_pax` (Option B) so every selected service carries its own headcount and duration, and establish one shared, server-authoritative dual-limit pricing contract.

Success means:
- All three catalog tables hold the confirmed structured fields and constraints while preserving existing IDs, organizer ownership, slugs, publishing/archiving timestamps, media references, and private/custom package ownership.
- Services support `fixed` and `base_excess` pricing with dual `pax` and `minutes` thresholds and hard caps (`rate` is reserved in the enum and disabled).
- `packages.contents` stores ordered inclusions (linked services with optional `pax` and `minutes`, plain items with `quantity` + `unit`, and notes) plus `exclusions`.
- `event_days_services.requested_pax` persists per-service headcount and is copied on reschedule by `move-event-day.ts`.
- Existing catalog rows migrate cleanly without losing canvas service links or historical data.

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
- `packages/contracts/src/catalog-service-terms.ts` — shared dual-limit pricing, `packages.contents`, `venues.house_rules`, and unit enums/schemas
- `packages/contracts/src/catalog.ts` — shared DTO types (`CatalogPackage`, service/venue content types)
- `packages/contracts/src/money.ts` — `pesosToCentavos` / `centavosToPesos` helpers
- `apps/api/src/services/event-days/move-event-day.ts` — reschedule copy SQL for `event_days_services`
- `apps/api/src/services/packages/` & `apps/api/src/services/services/` & `apps/api/src/services/venues/` — catalog persistence & cross-entity validation
- `apps/api/src/db/seed/` — rollout/curated catalog seeders

## Schema Contract

### 1. `packages` (preserve existing identity, ownership, `name`, `description`, `event_type`, `max_guests`, `price` whole pesos, `package_type`, `custom_for_booking_request_id`, `thumbnail_media_id`)

| Column | Type | Nullable | Rules / Purpose |
| --- | --- | --- | --- |
| `duration_minutes` | `INTEGER` | yes | Positive (`> 0`) when set. Example: `240` = 4 hours. |
| `default_down_payment_minor` | `BIGINT` | yes | Centavos (`>= 0`). `0` means no default down payment. |
| `venue_id` | `UUID` | yes | Composite FK `(organizer_id, venue_id)` → `venues(organizer_id, id)` `ON DELETE RESTRICT` (or `SET NULL` after approval — see Open Question). |
| `venue_is_optional` | `BOOLEAN` | no (default `false`) | Whether linked venue is optional. Must be `false` when `venue_id IS NULL`. |
| `contents` | `JSONB` | no (default `'{"inclusions":[],"exclusions":[]}'`) | Ordered inclusions + exclusions validated by Zod and DB shape check. |

`packages.contents` shape:
```json
{
  "inclusions": [
    { "type": "service", "service_id": "22222222-2222-4222-8222-222222222222", "pax": 100, "minutes": 240 },
    { "type": "item", "name": "Banquet chairs", "quantity": 100, "unit": "item" },
    { "type": "note", "text": "Welcome drinks on arrival" }
  ],
  "exclusions": ["Fireworks", "Corkage", "Overtime"]
}
```
- Allowed item inclusion `unit` values: `pax | hour | item | team | event`.
- Whole positive integers for count units (`pax`, `item`, `team`, `event`); positive finite decimal allowed for `hour` (e.g. `1.5`).
- Linked `service` inclusion accepts positive integer `pax` (optional), positive integer `minutes` (optional), or both. Package save MUST validate every `service_id` belongs to the same `organizer_id` and is not deleted. Service deletion/archival checks active package `contents` references.

### 2. `services` (preserve existing identity, ownership, `name`, `description`, `event_type`, `thumbnail_media_id`)

| Column | Type | Nullable | Rules / Purpose |
| --- | --- | --- | --- |
| `category` | `TEXT` | yes (during backfill) | Controlled category slug (e.g. `catering`, `hosting`, `photography`, etc.). |
| `provider_type` | `TEXT` | no (default `'in_house'`) | `CHECK (provider_type IN ('in_house', 'supplier'))`. |
| `available_quantity` | `INTEGER` | yes | Positive (`> 0`) when set. |
| `available_unit` | `TEXT` | yes | Required when `available_quantity` is set (e.g. `team`, `unit`). |
| `minimum_lead_days` | `INTEGER` | no (default `0`) | Non-negative (`>= 0`). |
| `pricing_mode` | `ServicePricingMode` enum | no | `'fixed' \| 'base_excess' \| 'rate'`. **`rate` is reserved and rejected by active write/quote validation until confirmed.** |
| `base_price_minor` | `BIGINT` | no | Centavos (`>= 0`). Fixed price or base charge. |
| `included_pax` | `INTEGER` | yes | Positive when set. Excess-pax start threshold only (NOT a minimum). |
| `included_minutes` | `INTEGER` | yes | Positive when set. Excess-time start threshold only (NOT a minimum). |
| `extra_pax_rate_minor` | `BIGINT` | yes | Centavos (`>= 0`). Charge per pax above `included_pax`. |
| `extra_hour_rate_minor` | `BIGINT` | yes | Centavos (`>= 0`). Charge per started hour above `included_minutes`. |
| `maximum_pax` | `INTEGER` | yes | Hard pax cap. If both set, `maximum_pax >= included_pax`. |
| `maximum_minutes` | `INTEGER` | yes | Hard time cap. If both set, `maximum_minutes >= included_minutes`. |

### 3. `venues` (preserve existing identity, ownership, `name`, `description`, `location`, `max_guests`, `fixed_price_pesos` whole pesos, `thumbnail_media_id`)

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

Example dual-limit calculation helper placed in `packages/contracts/src/catalog-service-terms.ts`:

```ts
export function calculateBaseExcessTotalMinor(input: {
  basePriceMinor: bigint;
  pax: number | null;
  minutes: number | null;
  includedPax: number | null;
  includedMinutes: number | null;
  extraPaxRateMinor: bigint | null;
  extraHourRateMinor: bigint | null;
  maximumPax: number | null;
  maximumMinutes: number | null;
}): { ok: true; totalMinor: bigint; extraPax: number; extraHours: number } | { ok: false; reason: "max_pax_exceeded" | "max_minutes_exceeded" | "missing_rate" } {
  if (input.maximumPax !== null && input.pax !== null && input.pax > input.maximumPax)
    return { ok: false, reason: "max_pax_exceeded" };
  if (input.maximumMinutes !== null && input.minutes !== null && input.minutes > input.maximumMinutes)
    return { ok: false, reason: "max_minutes_exceeded" };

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
- Keep `pricing_mode = 'rate'` guarded behind rejection until confirmed.

## Testing Strategy

**Checkpoint A — Data & Pricing (grouped, minimal):**
Follow `/home/zxero/.codex/testing.md` (API + DB read-back verification against the exact test database/tenant).
- Extend the existing migration/package test suite (`pnpm --filter @event-management/api test:packages`) with **one grouped test** covering:
  1. Forward migration + backfill from legacy `canvas` service widgets into `packages.contents` and legacy service pricing columns into `pricing_mode` / `base_price_minor` / `included_minutes` / `extra_hour_rate_minor`.
  2. DB constraints: composite organizer-scoped `packages.venue_id` FK rejects cross-organizer venue; `maximum_pax >= included_pax` and `maximum_minutes >= included_minutes`; `pricing_mode = 'rate'` rejected by active API contract; `event_days_services.requested_pax > 0`.
  3. Dual-limit calculation table cases: shorter/smaller than included charges `base_price_minor`; `NULL` included adds zero excess; `NULL` maximum imposes no cap; 10 extra pax + 15 extra minutes bills `10 * extra_pax_rate_minor + 1 * extra_hour_rate_minor`; exceeding `maximum_pax` OR `maximum_minutes` ends/rejects the service.
- Extend `test:event-days` with one assertion that `moveEventDayService` copies `requested_pax` to the replacement day.
- Do not add separate per-column or per-helper micro-test files.

## Boundaries

- **Always:** Keep existing IDs, slugs, RLS policies, media FKs, and custom/private package fields intact. Use integer centavos for every `*_minor` column. Validate same-organizer `service_id` entries on every `packages.contents` write. Run `pnpm db:validate && pnpm db:generate && pnpm db:check` after schema changes.
- **Ask first:** Dropping legacy columns (`services.hourly_rate_pesos`, `services.fixed_price_pesos`, `services.included_hours`, or `canvas`), enabling `pricing_mode = 'rate'`, or changing `packages.price` / `venues.fixed_price_pesos` from whole pesos to centavos.
- **Never:** Modify already-applied migrations, bypass RLS or organizer scoping, allow cross-organizer service/venue links in `packages`, or silently coerce `rate` mode rows into `fixed`/`base_excess`.

## Success Criteria

- `packages`, `services`, `venues`, and `event_days_services.requested_pax` match the schema contract above and pass `pnpm db:validate`, `pnpm db:check`, and `pnpm --filter @event-management/api check`.
- Dual-limit calculation matches the confirmed formula across all edge cases (`NULL` included, `NULL` max, under-included, both excesses active, hard cap reached on either side).
- `packages.contents` backfill preserves existing canvas service links and existing `serviceTerms` without dropping organizer ownership.
- `move-event-day.ts` copies `requested_pax` without altering confirmation evidence on the source day.
- Checkpoint A tests pass against the real test database with read-back verification.

## Out of Scope (Deferred)

- **`rate` pricing mode logic** — Enum reserved only; UI/API/pricing rules wait for user confirmation.
- **Converting existing whole-peso columns** (`packages.price`, `venues.fixed_price_pesos`) to centavos — Kept as-is per confirmed schema.
- **DB-level exclusion constraints for venue buffer overlap** — `setup_minutes` / `cleanup_minutes` are stored for feasibility review only.
- **Payment/down-payment collection tables** — `default_down_payment_minor` is catalog metadata only.

## Open Questions

1. **`packages.venue_id` delete behavior:** Should deleting a venue referenced by a package be blocked (`ON DELETE RESTRICT`) or detach the link (`ON DELETE SET NULL` with `venue_is_optional = false`)?
2. **Seeded `category` enum/list:** Should `services.category` be constrained by a fixed allow-list in SQL CHECK/enum or validated as a curated Zod list so new categories don't require migrations?
