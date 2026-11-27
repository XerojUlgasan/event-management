# Gather local integration

Started: 2026-11-28T01:46:51+08:00
Updated: 2026-11-28T01:48:16+08:00
Status: complete
Scope: Gather integration on local main and standard seed compatibility in the assigned operations worktree.
Checkout: chief/v3-operations from 9b9d4d2adbb24ff1ff3759b1491998c9b649b9b5
Continues: [Gather platform preview](2026-11-28_00-59-10_gather-platform-preview.md)

## Result

Local main includes the platform, organizer branding, and tenant-scoped operations. My Gather shows a customer's own inquiries across organizers and workspace links derived from their actual admin memberships. The isolated organizer seed supplies a published showcase with an ordered gallery for AMAC and Luna.

The standard seed now matches the organizer-aware Business information key and detects showcase slug collisions within the legacy workspace. The auth test uses the existing local storage fixture. The conversation activity test checks the historical migration first, then applies the remaining migrations before calling the current quotation services.

## Verification

On disposable PostgreSQL databases, all 21 auth tests passed with the Firebase Auth emulator, including the standard seed and Google identity cases. The four legacy seed and sample-photo checks passed, including a showcase slug shared across scopes. All 38 message tests passed, including quotation delivery for a formerly closed conversation.

## Resume here

Use the [Gather organizer fixture guide](../workflows/implement/references/development.md#gather-organizer-fixtures) for the two-organizer preview and the [standard seed guide](../../docs/SEED.md) for legacy fixtures. Review the compatibility commit before merging into local main.
