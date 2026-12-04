# Local fixture accounts

## SALIKHA rollout

Open `http://localhost:4321/login` and use the shared public fixture password in [salikha-fixtures.json](../../../../scripts/salikha-fixtures.json). These logins are for local development and QA.

| Email | Landing workspace |
| --- | --- |
| `superadmin1@gmail.com` | Platform dashboard |
| `admin1@gmail.com` | Styled by AMAC |
| `admin2@gmail.com` | Dapithapon Coastal Events |
| `admin3@gmail.com` | Luntian Studio Events |
| `customer1@gmail.com` through `customer10@gmail.com` | Customer dashboard |

To provision a new local database, apply `pnpm db:deploy` to the same loopback database used by the local Edge stack. Start local R2 and load its generated settings before seeding.

```sh
(set -a; . .scratch/local-r2/.env.r2.local; set +a; pnpm db:seed)
```

Run the same command on an existing local demo database to upgrade accounts still using their original fixture addresses. The seed updates their addresses and password hashes in place, preserving IDs and linked data. It keeps manually edited addresses and later password edits. If another account already owns a destination address, the seed fails and rolls back.

See the [local R2 setup](../../../areas/api/references/external-image-urls.md#local-r2-for-seeds-and-edge-functions) for setting up the Edge function environment.

## Test rooms

Start [local R2](../../../areas/api/references/external-image-urls.md#local-r2-for-seeds-and-edge-functions) before creating a room. From the repository root, give each room a unique prefix in the local bucket.

```sh
room=seed-check
(
  umask 077
  set -C
  mkdir -p ".room/.state/$room"
  {
    rg -v '^R2_OBJECT_PREFIX=' .scratch/local-r2/.env.r2.local
    node -e 'const {randomUUID} = require("node:crypto"); console.log("R2_OBJECT_PREFIX=test-rooms/" + process.argv[1] + "/" + randomUUID())' "$room"
  } > ".room/.state/$room/overrides.env"
)
pnpm room create "$room"
```

Run the room command from a checkout with the SALIKHA seed and select a revision that uses the same fixture logins. The room deploys migrations and runs `pnpm db:seed` against its isolated PostgreSQL database. Keep local R2 running and retain the room overrides when restarting so that existing media references resolve. Use the room URL returned after readiness and the fixture logins above.
