# Spec: Booking Catalog Picker (`catalog-search`) — V1

> **Decision (December 25, 2026):** the canvas and the old service pricing are removed completely, with no backfill, fallback or legacy support. The system is not live and holds only test data. Migration `20261225010000_remove_catalog_canvas_and_legacy_pricing` drops the columns; reset existing test databases with `pnpm db:reset`.

## Objective

Remove the legacy hourly-rate restriction from the booking service picker while preserving organizer and publication boundaries.

## Project Structure

- `apps/api/src/data/services/list-public-services-page.ts` — booking service picker query.

## Key Changes

- Remove the legacy `hourly_rate_pesos` restriction so `fixed` and `base_excess` services owned by the booking organizer appear in the picker.
- Keep `archived_at IS NULL`, `organizer.published_at IS NOT NULL`, and `organizer_id = bookingOrganizerId`.
- Exclude `pricing_mode = 'rate'` until its semantics are confirmed.

## Testing Strategy

Follow `/home/zxero/.codex/testing.md` and the grouped Checkpoint B flow in [capability-map.md](capability-map.md). Verify that eligible fixed and base-excess services appear, and that archived services and services belonging to another organizer do not.

## Boundaries

Preserve organizer scoping and published/unarchived checks. Do not expose private or custom packages in public results.

## Success Criteria

The booking picker returns eligible fixed and base-excess services without the legacy hourly-rate restriction, while enforcing its organizer and publication boundaries.
