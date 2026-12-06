# Local workspace resources

Use these rules before creating a worktree, starting or reusing a container, dev server, emulator or tunnel, or asking another agent to do so.

## Choose the checkout and runtime

1. Record the checkout, revision, local changes, test cases and their required services. Inspect existing worktrees, room state, Docker projects and listeners before allocating anything. Tell the lead or user what you are creating, why reuse would fail, who owns it and when it stops. Include the same information in delegation briefs.
2. Keep research, review and planning in the current checkout. For writing assignments, follow the [repository worktree policy](../../../../AGENTS.md#local-workspaces-and-services). A tester or reviewer uses that assignment's checkout and existing verified runtime if compatible. Use the shared pnpm store with separate workspace links. Install dependencies only when the selected checkout needs them.
3. Choose the smallest runtime that exercises the required behavior. Static checks need zero services. Database-backed suites use the disposable PostgreSQL runner. For seeded browser and Node API flows, use a compatible room. For Edge, Realtime, provider auth or storage integration, start the services that case depends on and verify the actual target. [API verification](../../../areas/api/references/verification.md) · [Test room fixtures](accounts.md#test-rooms)
4. Default to one active local application test stack for this project. Queue additional heavy cases or use authorized CI or previews. Before borrowing a runtime, verify it serves the assigned checkout and commit, uses compatible migrations and fixture scope, and is safe for the case's writes. Use a separate test database or sequential run where test actions would conflict. Use the existing R2 emulator only with a unique room prefix and confirmed compatibility.

Run `pnpm room inventory` for recorded rooms, live processes, Docker labels, named volumes, and private-log sizes. Unrecorded resources are observations for manual review. Use `node scripts/room.mjs inventory` if the checkout has no dependencies installed. Plain `pnpm room start NAME --worktree PATH` binds a room to a registered checkout without creating another one. Room tooling permits one managed application room at a time per repository, including across linked worktrees.

If Docker reports that its predefined address pools are fully subnetted, confirm the failed room cleaned up. Check existing Docker networks and host routes. For a recorded room, an operator can provision `supabase_network_<project>` with the exact `com.supabase.cli.project=<project>` label and a verified non-overlapping subnet, then retry the same room. Record that bridge as task-owned and verify its removal when the room closes. Leave unrelated bridges and Docker daemon settings alone.

## Database tests

For database-backed API suites, run one or more existing `test:*` scripts in a single invocation from the assigned checkout.

```sh
pnpm db:test test:rls test:background-jobs
```

The runner starts one PostgreSQL 17 container with pgvector, creates the local `anon` and `authenticated` test roles, and runs the selected scripts sequentially on an isolated loopback port. Suites that already create their own databases do so on this instance. The runner passes its own database settings, skips the API dotenv file, and removes its own disposable container and volume after use. The image stays cached. Inspect each [suite's entry point](../../../../apps/api/package.json) for prerequisites. Install dependencies in the assigned checkout before Docker startup if needed.

If the owner was killed and left the fixture server running, use `pnpm db:test --recover`. Recovery verifies the repository and process identity before stopping the exact container. Run this only for the discarded test fixture. Keep database templates as a measured optimization if migration replay becomes the limiting step. Run Edge or hosted integration tests with their real services when those paths matter.

## Release resources

- Give one person or agent responsibility for stop and verification. Record the exact room and Docker project IDs, checkout, commit, database name or fixture scope, and tunnel or emulator owner when applicable. Keep credentials and private logs out of handoffs.
- Stop the tunnel first if the task started one. Stop the task-owned room with `pnpm room stop NAME` and verify its status, listeners, and exact Docker project. Use `pnpm room recover NAME` for a stranded room whose supervisor exited, even if the checkout was removed. Do this after success, failure, and cancellation. Preserve the checkout, useful artifacts and persistent room data. Keep pre-existing and shared services running.
- Before retiring a worktree, verify it has no active owner and save recoverable commits, local edits and important ignored files. Remove a clean checkout with Git's worktree command. Review missing checkout registrations with `git worktree prune --dry-run`. Separate container, volume, R2, and worktree decisions. Broad Docker prune commands can remove retained data and other projects' caches.
- Record the checkout and revision, results, remaining evidence and resource disposition in the handoff. Room-generated logs rotate at 4 MiB with one retained rotation per log. Save useful failure evidence before a rerun. Settle finished agent threads in the tool that owns them. Use supported retention for generated logs and captures. Preserve session history and pinned or resumable work. Review old fixture data by owner before deletion.
