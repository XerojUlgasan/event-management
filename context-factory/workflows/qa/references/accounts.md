# Local fixture accounts

## Local seed and logins

Choose a login from the checked-in [fixture manifest](../../../../scripts/salikha-fixtures.json). Confirm the intended role and organizer membership in the fixture definition and authenticated `/v1/me`. Use the login page on the active local web origin.

To provision a new local database, apply `pnpm db:deploy` to the same loopback database used by the local Edge stack. Start local R2 and load its generated settings before seeding.

```sh
(set -a; . .scratch/local-r2/.env.r2.local; set +a; pnpm db:seed)
```

On an existing local fixture database, review the [account writer](../../../../apps/api/src/db/seed/rollout.ts) before rerunning the seed. Check legacy fixture upgrades, identity conflicts, and preservation of saved edits when relevant.

See the [local R2 setup](../../../areas/api/references/external-image-urls.md#local-r2-for-seeds-and-edge-functions) for setting up the Edge function environment.

## Test rooms

Choose the checkout and room command in [local workspace resources](local-workspaces.md#choose-the-checkout-and-runtime). Reuse a compatible [local R2](../../../areas/api/references/external-image-urls.md#local-r2-for-seeds-and-edge-functions) or start it on loopback. From the primary repository checkout, give the room a unique storage prefix.

```sh
room=seed-check
checkout=/path/to/assigned/worktree
(
  umask 077
  set -C
  mkdir -p ".room/.state/$room"
  {
    rg -v '^R2_OBJECT_PREFIX=' .scratch/local-r2/.env.r2.local
    node -e 'const {randomUUID} = require("node:crypto"); console.log("R2_OBJECT_PREFIX=test-rooms/" + process.argv[1] + "/" + randomUUID())' "$room"
  } > ".room/.state/$room/overrides.env"
)
pnpm room start "$room" --worktree "$checkout"
```

For local Edge tests, use loopback R2 and run [`pnpm room start NAME --worktree PATH --edge`](../../../../scripts/room.mjs). The room builds and serves the local `api` function, connects it to R2 on the room's Docker bridge, and points Astro at Edge. With a custom R2 port, read the settings from `.scratch/local-r2-PORT/.env.r2.local`. In room status, `edge` is the direct function URL and `api` is the Node URL. Without `--edge`, Astro uses Node.

Verify the applied migrations, fixture revision, and issued URL before using the room. Reuse the same R2 settings and overrides when restarting so media still resolves. Follow [room cleanup](local-workspaces.md#release-resources) at handoff.
