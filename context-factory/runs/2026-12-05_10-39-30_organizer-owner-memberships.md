# Organizer owner memberships

Started: 2026-12-05T10:34:00+08:00
Updated: 2026-12-05T10:39:30+08:00
Status: complete locally
Scope: Ownership, Starter checkout, and organizer permissions
Checkout: `main` at `4b1aa0ae` with local changes
Continues: [Starter checkout and workspace switching](2026-12-05_10-12-06_starter-organizer-onboarding.md)

## Result

Starter checkout now creates a pending owner membership for a private business. Capture activates the owner in the subscription transaction. The owner saves the business name on the organizer. The migration converts onboarding links and then removes the old table. Each business can have one owner and several admins. Existing admins without an onboarding link retain their role.

## Verification

The isolated Supabase migration preserved two paid and named organizers, three existing admin memberships, and one pending checkout. Through its running Edge API, an existing paid owner opened Billing and the unpaid owner received HTTP 403 for the organizer workspace. The unpaid owner resumed the same Xendit sandbox payment ID. Focused PostgreSQL suites covered owner activation, access, duplicate capture, membership constraints, and Realtime authorization. The organizer inquiry suite also exercised replies and notifications with an activated owner.

## Resume here

Apply [the owner membership migration](../../apps/api/prisma/migrations/20261205023434_organizer_owner_memberships/migration.sql) with the matching API bundle. See [identity and responsibilities](../business/identity.md) and [organizer subscriptions](../business/product.md#organizer-subscriptions). Provider capture activation was exercised with fixtures for this change.
