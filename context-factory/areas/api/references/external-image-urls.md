# Catalog media and image migrations

## Local R2 for seeds and Edge Functions

On Linux, [`pnpm dev`](../../../../scripts/dev.mjs) starts Wrangler's simulated `salikha-local` bucket after starting local Supabase, and stops the R2 process when the dev session ends. Use [`pnpm r2:dev --loopback`](../../../../scripts/dev-r2.mjs) for Node-only rooms and seeds when no compatible emulator is running. This mode needs no Supabase network. For Edge, `pnpm r2:dev` adds the S3 relay on the Supabase Docker bridge. Wrangler keeps the objects in `.scratch/local-r2/state` between restarts.

The command generates `.scratch/local-r2/.env.r2.local` with the endpoint, local access key, secret, and bucket name. Use `--loopback --port PORT` for separate storage in `.scratch/local-r2-PORT`. [Edge-enabled rooms](../../../workflows/qa/references/accounts.md#test-rooms) add their own relay and generate private function settings. For standalone `pnpm dev`, replace the matching R2 variables in `apps/supabase/.env.functions`, then restart the local function. Keep the bucket running while the app serves those images. The production deploy command requires a hosted HTTPS R2 endpoint in its function environment.

To run the database seed with the same local storage, load the generated settings for the seed process. Use a local development database with migrations applied.

```sh
(set -a; . .scratch/local-r2/.env.r2.local; set +a; pnpm db:seed)
```

## Uploads, filing, and cleanup

Trace behavior from the [catalog upload/read routes](../../../../apps/api/src/controllers/catalog-media/) or [showcase routes](../../../../apps/api/src/controllers/showcase/) into the media services and current reference queries. Keep validated file signatures, [upload and body limits](../../contracts/references/shared-limits.md), and public/private access checks aligned. Exercise published, unpublished, wrong-organizer, and private-proposal cases as applicable. Check cache headers and video byte ranges when touching streaming.

- Derive Storage paths from server-verified owner references. Follow [promotion](../../../../apps/api/src/services/catalog-media/promote-catalog-media.ts) and [ownership queries](../../../../apps/api/src/data/catalog-media/catalog-media-ownership.ts). Retain the readable source while copying, commit the destination key before deleting the source object, and check a read racing with promotion. Preserve deterministic retries and media identity.
- Inspect all current [reference checks](../../../../apps/api/src/data/catalog-media/has-catalog-media-reference.ts) before adding or changing an owner. Verify that cleanup preserves shared references, handles a failed Storage delete, and can retry abandoned uploads. Inspect [stale cleanup](../../../../apps/api/src/services/catalog-media/cleanup-stale-catalog-media.ts) and the target before using `pnpm --filter @event-management/api media:cleanup`.
- For private proposal copies, verify separate media IDs and keys, rollback of the owner save, and safe cleanup of staged objects. For imports or migrations, inspect stored keys and pending SQL on the actual target. Verify a legacy read and plan backfill or cleanup only within the approved data scope.

Use the package and storage suites listed in [API scripts](../../../../apps/api/package.json). A storage double can verify requests, retry paths, and reference rules. Hosted R2 access requires separate evidence.
