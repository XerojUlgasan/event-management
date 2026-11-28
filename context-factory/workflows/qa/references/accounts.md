# Local fixture accounts

Run [the database seed](../../../../docs/SEED.md) on the local database first. Sign in with email and password.

| Email | Workspace | Role |
| --- | --- | --- |
| `admin@amac.gather.test` | AMAC | Organizer admin |
| `admin@luna.gather.test` | Luna | Organizer admin |
| `customer@gather.test` | My Gather | Customer |

The standard seed uses the shared `LOCAL_PASSWORD` fixture value in [the seed source](../../../../apps/api/src/db/seed/context.ts). An isolated preview can set its own password when creating these accounts. Reruns preserve the password already stored for each fixture.
