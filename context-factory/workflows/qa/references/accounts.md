# Local fixture accounts

## SALIKHA rollout

Open `http://localhost:4321/login` and use the local password stored under `SALIKHA_SEED_PASSWORD` in the ignored file `.secrets/salikha-rollout.env.local`. Keep the file at mode `0600`. The application has no documented default password for these accounts.

| Address at `salikha.example.test` | Landing workspace |
| --- | --- |
| `super-admin` | Platform dashboard |
| `amac-admin` | Styled by AMAC |
| `dapithapon-admin` | Dapithapon Coastal Events |
| `luntian-admin` | Luntian Studio Events |
| `customer01` through `customer10` | Customer dashboard |

To provision a new local database, apply `pnpm db:deploy` to the same loopback database used by the local Edge stack. Start local R2 and load its generated settings, then run the standard seed with the private password file. A rerun preserves existing hashes, so keep the same file for that database.

```sh
( umask 077; set -C
  mkdir -p .secrets
  node -e 'process.stdout.write("SALIKHA_SEED_PASSWORD=" + require("node:crypto").randomBytes(24).toString("base64url") + "\n")' > .secrets/salikha-rollout.env.local
)
(set -a; . .scratch/local-r2/.env.r2.local; . .secrets/salikha-rollout.env.local; set +a; pnpm db:seed)
```

See the [local R2 setup](../../../areas/api/references/external-image-urls.md#local-r2-for-seeds-and-edge-functions) for setting up the Edge function environment.

## Test rooms

Start [local R2](../../../areas/api/references/external-image-urls.md#local-r2-for-seeds-and-edge-functions) before creating a room. From the repository root, give each room a private password and a unique prefix in the local bucket:

```sh
room=seed-check
(
  umask 077
  set -C
  mkdir -p ".room/.state/$room"
  {
    rg -v '^R2_OBJECT_PREFIX=' .scratch/local-r2/.env.r2.local
    node -e 'const {randomBytes, randomUUID} = require("node:crypto"); console.log("R2_OBJECT_PREFIX=test-rooms/" + process.argv[1] + "/" + randomUUID()); console.log("SALIKHA_SEED_PASSWORD=" + randomBytes(24).toString("base64url"))' "$room"
  } > ".room/.state/$room/overrides.env"
)
pnpm room create "$room"
```

Run the room command from a checkout with the SALIKHA seed and select a revision with the same seed configuration check. The room deploys migrations and runs `pnpm db:seed` against its isolated PostgreSQL database. Keep local R2 running and retain the room overrides when restarting, since the seed preserves saved passwords and media references. Use the room URL returned after readiness and the same account addresses listed above, with that room's password.
