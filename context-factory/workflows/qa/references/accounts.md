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

Check [local workspace resources](local-workspaces.md) before allocating a room. Select the intended checkout and revision. Reuse [local R2](../../../areas/api/references/external-image-urls.md#local-r2-for-seeds-and-edge-functions) when compatible, or start it in loopback mode for Node. From the primary repository checkout, give each room a unique prefix in the local bucket.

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

For local Edge tests, use loopback R2 and append `--edge` to the [room command](../../../../scripts/room.mjs) on each start. The room builds and serves the local `api` function, connects it to R2 on the room's Docker bridge, and points Astro at Edge. With a custom R2 port, read the settings from `.scratch/local-r2-PORT/.env.r2.local`. In room status, `edge` is the direct function URL and `api` is the Node URL. Without `--edge`, Astro uses Node.

Use `pnpm room create NAME REVISION` when the task genuinely needs a new detached checkout. Verify the room applied migrations and seeded the selected revision's fixtures. Use the issued URL after readiness. Keep local R2 and the room overrides available when restarting so existing media references resolve. Stop a task-owned room with `pnpm room stop "$room"` and verify it with `pnpm room status "$room"`. Preserve its checkout and volumes.
