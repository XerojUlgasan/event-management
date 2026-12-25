# Spec: Catalog Picker, AI Search & Knowledge Indexing (`catalog-search`) — V1

> **Decision (December 25, 2026):** the canvas and the old service pricing are removed completely, with no backfill, fallback or legacy support. The system is not live and holds only test data. Migration `20261225010000_remove_catalog_canvas_and_legacy_pricing` drops the columns; reset existing test databases with `pnpm db:reset`. This replaces any statement below about keeping, backfilling or auditing legacy canvas and price data.

## Objective

Remove the legacy hourly-rate restriction from the booking service picker, update AI catalog search and recommendations to filter and describe structured catalog fields (including dual `pax` + `minutes` `base_excess` pricing), and switch catalog knowledge indexing from legacy canvas widgets to structured catalog data while preserving strict public-vs-private package boundaries.

## Tech Stack

- Node.js, TypeScript (`6.0.3`), Kysely (`^0.29.7`), PostgreSQL (+ `pgvector` `vector(768)`)
- Zod (`^4.6.7`), Vercel AI SDK (`ai` `^7.0.173`)
- Background jobs worker (`apps/api/src/workers/background-jobs.ts`)

## Commands

- Typecheck: `pnpm --filter @event-management/api check`
- Grouped catalog knowledge & search tests (Checkpoint B): `pnpm --filter @event-management/api test:catalog-knowledge && pnpm --filter @event-management/api test:organizer-assistant`
- Catalog embedding script (manual/dev only): `pnpm --filter @event-management/api catalog:embed`
- Lint: `pnpm lint`

## Project Structure

- `apps/api/src/data/services/list-public-services-page.ts` — booking service picker query (line 38 currently requires `hourly_rate_pesos IS NOT NULL`)
- `apps/api/src/services/ai/search-public-catalog.ts` — AI tool input contract (`pricingType: z.enum(["fixed", "hourly"])`) and search orchestration
- `apps/api/src/data/ai/search-public-catalog.ts` — SQL filtering for public packages & services
- `apps/api/src/data/ai/public-catalog-queries.ts` — shared public visibility filters
- `apps/api/src/services/ai/catalog-service-terms.ts` — AI formatting of service pricing terms
- `apps/api/src/services/ai/get-public-catalog-item.ts` & `apps/api/src/data/ai/get-public-catalog-item.ts`
- `apps/api/src/services/ai/get-my-booking-facts.ts` — booking facts read (include `requested_pax`)
- `apps/api/src/services/ai/catalog-recommendations.ts`
- `apps/api/src/services/ai/load-catalog-knowledge-source.ts` — currently calls `readCatalogSectionsService(db, owner)`
- `apps/api/src/data/ai/load-knowledge-sources.ts`
- `apps/api/src/services/ai/catalog-knowledge-hash.ts` & `apps/api/src/services/ai/catalog-knowledge-status.ts`
- `apps/api/src/services/ai/retrieval/` — embedding generation & vector search

## Key Changes

1. **Booking service picker (`list-public-services-page.ts`):**
   - Remove `.where("hourly_rate_pesos", "is not", null)` so `fixed` and `base_excess` services owned by the booking organizer appear in the picker.
   - Keep `archived_at IS NULL`, `organizer.published_at IS NOT NULL`, and `organizer_id = bookingOrganizerId`.
   - Exclude `pricing_mode = 'rate'` until confirmed (or mark unavailable if present).
2. **AI search filters (`search-public-catalog.ts` & `data/ai/search-public-catalog.ts`):**
   - Replace/extend `pricingType: z.enum(["fixed", "hourly"])` to support `fixed` and `base_excess` (using `pricing_mode` and `base_price_minor`).
   - Convert `minPricePesos` / `maxPricePesos` filters to centavos via `pesosToCentavos` when filtering `base_price_minor`.
   - Allow `pax` filter on services where `maximum_pax` is set (optional — keep `pax` matching `NULL` max as unlimited if enabled).
3. **Knowledge source & hashing:**
   - Replace `readCatalogSectionsService` dependency in `load-catalog-knowledge-source.ts` with structured markdown serialization of:
     - `packages`: description, `event_type`, `max_guests`, `price`, `duration_minutes`, `default_down_payment_minor`, linked venue name/optionality, `contents.inclusions` (resolved service names + `pax`/`minutes` or item `quantity` + `unit`, notes), `contents.exclusions`.
     - `services`: description, `category`, `provider_type`, `available_quantity` + `available_unit`, `minimum_lead_days`, `pricing_mode`, `base_price_minor`, `included_pax`, `included_minutes`, `extra_pax_rate_minor`, `extra_hour_rate_minor`, `maximum_pax`, `maximum_minutes`.
   - Update `catalog-knowledge-hash.ts` so edits to any structured catalog field trigger re-indexing.
   - Keep `media_assets` image embeddings for thumbnails and non-canvas media intact.
4. **Booking facts (`get-my-booking-facts.ts`):** Include `requested_pax` alongside `requested_hours` when reporting a customer's selected services.
5. **Privacy boundary:** Public search, recommendations, and knowledge indexing MUST continue filtering `packages.package_type = 'catalog'`, `published_at IS NOT NULL`, and `archived_at IS NULL`. Private/custom packages (`package_type = 'custom'`) must never appear in public results or knowledge embeddings.

## Code Style

Convert peso filter inputs cleanly using `@event-management/contracts/money` (`pesosToCentavos`) before comparing against `*_minor` SQL columns, and never interpolate untrusted query text into raw SQL strings.

## Testing Strategy

**Checkpoint B — Flows, Quotes & Search (grouped, minimal):**
Follow `/home/zxero/.codex/testing.md`.
- Run `test:catalog-knowledge` and `test:organizer-assistant` updated for structured knowledge sources and `pricing_mode`.
- Include one grouped assertion set verifying:
  1. Booking picker returns `fixed` and `base_excess` services even when `hourly_rate_pesos` is `NULL`.
  2. AI search filters by `fixed` and `base_excess` using centavo bounds accurately and rejects `rate`.
  3. Re-indexing detects changes to `packages.contents` and dual-limit service fields (hash changes).
  4. Private/custom (`package_type = 'custom'`) and archived items are excluded from public picker, AI search, and knowledge index.

## Boundaries

- **Always:** Preserve `organizer_id` scoping, published/unarchived checks, and `package_type = 'catalog'` on public queries. Keep `pricing_mode = 'rate'` excluded from public search/picker until confirmed.
- **Ask first:** Adding `venues` to `catalog_knowledge` vector indexing (currently `CatalogKnowledge` links only `package_id` and `service_id`), or changing the `vector(768)` embedding model/dimension.
- **Never:** Leak private/custom packages into AI public search or shared embeddings, or trigger live paid embedding jobs unexpectedly during unit tests.

## Success Criteria

- Booking picker returns active `fixed` and `base_excess` services with `hourly_rate_pesos = NULL`.
- AI search and `catalog-service-terms.ts` accurately describe dual-limit `base_excess` rules and never reference legacy canvas widgets.
- Knowledge indexing reads structured catalog fields and updates `content_hash` when those fields change.
- Private/custom and archived listings never appear in public search or embeddings.
- Checkpoint B search/knowledge tests pass.

## Out of Scope (Deferred)

- **Adding venues to `catalog_knowledge` embeddings** — Not part of current `CatalogKnowledge` schema; park as future enhancement if requested.
- **`rate` pricing mode filters** — Deferred until user confirms `rate` semantics.
- **AI prompt/persona redesign** — Only update tool contracts, pricing descriptions, and facts needed for structured catalog data.

## Open Questions

1. **AI `pricingType` filter backward compatibility:** Should `searchPublicCatalogInputSchema` drop `"hourly"` immediately or accept `"fixed" | "base_excess"` only once existing prompts/tool descriptions are updated in the same PR?
2. **Venue knowledge indexing:** Confirm whether V1 AI search should stay limited to `package` and `service` (matching current `catalog_knowledge`), or expand to `venue` in a separate follow-up.
