# SALIKHA organizer subscriptions roadmap

**Status** · Proposal for future implementation. Baseline reviewed on `main` at `667063c6` on 2026-12-04.

The [organizer subscription payment specification](organizer-membership-spec.md) defines the first implementation phase for checkout and recurring billing. The broader pilot and access rules below are proposals for later rollout decisions.

**Proposed first release** · One monthly PHP plan per organizer business, starting with a small group of existing organizers and one PayMongo-approved recurring payment method. SALIKHA charges the organizer for platform access. The [product scope](product.md#product-scope) excludes customer event payments. Start with a configured plan and a read-only Super Admin billing view. Add public self-serve onboarding, more tiers, annual billing, and plan changes after the pilot.

## Starting point at `667063c6`

- PR #64 added the [webhook table migration](../../apps/api/prisma/migrations/20261204141756_add_paymongo_webhook_events/migration.sql) and its Prisma and Kysely types. The table records event type, test/live mode, payload and processing timestamps. It has a unique `(livemode, dedupe_key)` index, RLS, and client grants revoked. The application has yet to wire a PayMongo receiver, event processor, or subscription records.
- The local files contain the configuration names `PAYMONGO_SECRET_KEY` and `PAYMONGO_WEBHOOK_SECRET` in `apps/supabase/.env.functions`, and `PAYMONGO_PUBLIC_KEY` in `apps/web/.env`. Names were checked without inspecting values. Verify key mode, endpoint registration, merchant capability, and migration history on each intended runtime before integration.
- `organizer_memberships` links users to businesses. Workspace access uses a saved `admin` role and the selected organizer membership. `/organizers/start` creates a browser-local workspace, while the real workspace checks `/me` for saved membership. `/app/platform/subscriptions` displays demo data behind a real Super Admin check. The public and platform organizer directories share an unfiltered query, and public storefront and inquiry lookups can use the slug directly. [Organizer authorization](../../apps/api/src/middleware/auth.ts) · [Onboarding](../../apps/web/src/lib/services/salikha/organizers.ts) · [Platform page](../../apps/web/src/pages/app/platform/%5B...path%5D.astro) · [Directory routes](../../apps/api/src/controllers/platform/index.ts) · [Storefront lookup](../../apps/api/src/services/venues/organizer-catalog.ts) · [Inquiry submission](../../apps/api/src/services/organizers/create-inquiry.ts)

## Decisions before enabling billing or access restrictions

| Decide | Proposal for the pilot |
| --- | --- |
| Plan, price, and benefits | Approve one monthly PHP price, what the plan unlocks, and how the price, billing date, automatic renewal, and cancellation terms appear before payment. Use a versioned plan mapping by environment. |
| Who may subscribe or cancel | Use pre-provisioned pilot businesses and an explicitly approved billing actor within each business. Decide whether all saved organizer admins can manage billing. Keep the app role and tenant membership checks on every billing action. |
| Eligibility and storefronts | Approve pilot eligibility before offering checkout. Decide if verification must be complete before a charge. Define the effect of verification, publication, and suspension independently of paid access. |
| Failure, cancellation, and disputes | Approve the grace period, whether access continues through the paid-through date after cancellation, and how to handle an open invoice, refunds, and disputes. Assign a support owner for recovery and payment-method replacement. |
| Existing organizers and customers | Enforce the policy only for explicitly enrolled pilot businesses first. Approve how to transition existing organizers and what access customers and organizers retain for existing inquiries, messages, quotations, and schedules. |

### Proposed access behavior to approve

| Billing condition | New discovery, publishing, and inquiries | Billing and existing records |
| --- | --- | --- |
| Pending first payment or abandoned checkout | Keep paid features locked for the pilot business. | Keep checkout and retry available to the authorized billing actor. |
| Verified paid period | Allow subscribed features when publication and platform eligibility permit them. | Apply normal tenant and customer ownership rules. |
| Renewal failure | Honor paid time and any approved grace period. Restrict new activity after that boundary if recovery fails. | Show recovery status. Keep billing and servicing existing events available under the approved policy. |
| Cancelled with time remaining | Proposed access through the already paid date, then apply expiry rules. | Show cancellation and the access end date. Resolve any open invoice under the approved policy. |
| Expired or unpaid beyond grace | Hide from public discovery and direct storefronts and block new inquiries under the proposed pilot policy. | Preserve records, customer access to their own history, and organizer billing recovery. Approve the exact organizer actions allowed on existing records. |

Platform suspension takes precedence over paid access. Define suspension rules independently, including access to existing records. PayMongo's cancellation stops future invoices immediately, and existing open invoices may still be collectible. SALIKHA must decide and track its own paid-access end date. [PayMongo subscription lifecycle](https://docs.paymongo.com/docs/payment-acceptance-subscriptions) · [SALIKHA identity rules](identity.md)

## Delivery sequence

### 0. Confirm PayMongo account access and test the billing cycle

Confirm scheduled subscriptions in test and live modes with PayMongo for the platform merchant account. The capability requires separate activation. PayMongo's subscription guide documents Visa/Mastercard with Card Vaulting and Maya. Treat recurring GCash as account-specific until PayMongo confirms support and the team proves it in test mode. Select one enabled method and validate the first invoice Payment Intent and authorization flow before designing checkout. [PayMongo account capabilities](https://docs.paymongo.com/docs/account-settings-account-capabilities) · [PayMongo Subscriptions API](https://docs.paymongo.com/docs/payment-acceptance-subscriptions) · [PayMongo Subscriptions FAQ](https://www.paymongo.com/en-ph/products/accept-payments/subscriptions)

**Exit check.** In test mode, capture redacted examples of the plan, first payment, renewal, and cancellation. Use PayMongo's `test_cycle` endpoint if enabled. Verify event types and signed payloads the account actually delivers, the provider fields for the billing boundary and their time zone semantics, open-invoice behavior on cancellation, and whether subscription creation supports provider idempotency. If recurring access is unavailable, keep checkout disabled and resolve the capability with PayMongo. [PayMongo test-cycle endpoint](https://docs.paymongo.com/reference/trigger-a-new-subscription-cycle) · [Subscription resource](https://docs.paymongo.com/reference/subscription-resource) · [Invoice resource](https://docs.paymongo.com/reference/invoice-resource)

### 1. Add organizer-owned billing records and checkout

Use the organizer's stable database ID for billing ownership. Store the configured plan and version, provider mode and plan/customer/subscription IDs, checkout attempt, and invoice history keyed by provider invoice ID and mode. Store PayMongo status separately from SALIKHA's paid-through date and access rules. Use one open checkout or recurring subscription per organizer and mode, with database constraints for concurrent requests. Use the [Prisma migration and Kysely workflow](../areas/api/references/database-and-migrations.md) and keep billing tables server-accessed.

Build a session-protected checkout for an existing pilot workspace. Bind the actor and requested organizer explicitly. Determine the plan and amount server-side. Create or resume a persisted attempt and use the first invoice's Payment Intent for authorization. On an ambiguous create timeout, reconcile the recorded attempt before creating a replacement. The return page reads saved status and can show **Awaiting confirmation**. Keep secret keys on the server. Use the public key only for the chosen client-side PayMongo flow when required, and keep card details out of SALIKHA servers, storage, and logs. [PayMongo first payment](https://docs.paymongo.com/docs/payment-acceptance-subscriptions) · [PayMongo go-live checklist](https://docs.paymongo.com/docs/payment-acceptance-go-live-checklist)

**Exit check.** Refreshing, double-submitting, or interrupting checkout leaves one recoverable attempt. An admin cannot act on another organizer or change the amount. A cancelled or forged browser return grants zero paid access.

### 2. Verify, process, and reconcile webhooks

Add the PayMongo route to the Hono app and [Edge route dispatcher](../../apps/api/src/edge/match-route.ts). Register distinct HTTPS endpoints and signing secrets for test and live. Verify `Paymongo-Signature` against the original body with the endpoint secret and expected mode. Persist the verified event by provider event ID and mode before acknowledging. Where processing is asynchronous, persist or enqueue it durably before responding and configure a consumer for the deployed Edge runtime. [PayMongo signature setup](https://docs.paymongo.com/docs/developer-tools-webhook-setup-management) · [PayMongo delivery behavior](https://docs.paymongo.com/docs/developer-tools-webhooks-key-concepts) · [Repository queue and worker setup](../areas/background-jobs/SKILL.md)

Use `subscription.invoice.paid` as the candidate payment signal. Match it to the saved subscription and invoice, checking mode, customer, amount, and currency. Write the invoice result, paid period, and processed marker atomically. Extend the term once per eligible invoice cycle. Use the documented invoice failure and subscription status events to trigger status updates or reconciliation. Resolve unknown or mismatched events through support. Reject stale state changes and consult PayMongo for missing or ambiguous events. Provide a replay path, reconcile subscriptions and invoices periodically, and set an access-controlled retention period for event payloads. [PayMongo event catalog](https://docs.paymongo.com/docs/developer-tools-webhooks-events) · [PayMongo delivery replay](https://docs.paymongo.com/docs/retry-a-webhook-delivery)

**Exit check.** Real signed test events flow from PayMongo through the running Edge endpoint into PostgreSQL and the final persisted result. Replays, parallel delivery, stale events, mode or amount mismatches, invalid signatures, and failures between receipt and processing cannot double-credit or alter another tenant. Reconciliation repairs a deliberately missed event. Verify the paid-through date at month-end and when a renewal overlaps cancellation.

### 3. Connect billing screens and enforce the approved rules

Replace the pilot organizer's simulated billing actions with saved plan, invoice status, paid-through date, and renewal, recovery, or cancellation information. Start with a support-assisted flow for operations that the pilot UI cannot safely complete. Replace platform subscription sample records with role-gated billing summaries and record operator actions. Route public discovery, direct storefront and listing URLs, media and search feeds, guest chat entry, new inquiry submission, and publishing through the approved server-side policy. Keep the billing recovery path accessible. Apply separate checks to public and Super Admin directory consumers so staff can see inactive businesses. Follow the [frontend](../areas/frontend/SKILL.md) and [shared-package reuse](../areas/packages/references/reuse.md) guidance when implementing screens.

**Exit check.** With two organizers and one shared customer, verify direct API requests and browser flows for valid access, expiry, renewal recovery, cancellation, and suspension. Verify that existing record access follows the approved policy after expiry. Leaving the pilot flag off preserves current access for other organizers. [Organizer ownership and migration workflow](../areas/api/references/database-and-migrations.md#organizer-ownership)

### 4. Roll out to a pilot, then open onboarding

Exercise the billing lifecycle in the worktree's running stack using the database the Edge API actually serves. Run relevant existing `test:edge`, `test:rls`, `test:organizer-inquiries`, and, if using the queue, `test:background-jobs` scripts in `@event-management/api`, and add focused lifecycle coverage. Before live enablement, verify the migration state, live endpoint, secrets, consumer, and reconciliation from the intended deployment. Obtain approval before making a live charge. Compare PayMongo and SALIKHA for the first paid cycle and first renewal before expanding the pilot. Monitor unprocessed events, reconciliation differences, and subscription recovery. [Repository API verification](../areas/api/references/verification.md) · [PayMongo go-live checklist](https://docs.paymongo.com/docs/payment-acceptance-go-live-checklist)

If rollout needs to pause, disable new checkout and revert scoped access enforcement while continuing to ingest events and reconcile existing subscriptions. PayMongo can still renew existing subscriptions while SALIKHA checkout is disabled. Handle any decision to stop billing those subscriptions explicitly with PayMongo and with affected organizers.

**Exit check.** The team can account for all pilot invoices and access changes and demonstrate the pause procedure. For public onboarding, replace browser-local workspace creation with idempotent server provisioning of the organizer, unique slug, owner membership, and required defaults. Approve how a customer gains organizer admin access, and verify the normal `/organizers/start` → workspace → checkout path, including replay and slug conflicts, before enabling it publicly. [Current onboarding entry](../../apps/web/src/components/public/site/OrganizerOnboarding.tsx) · [Persisted workspace gate](../../apps/web/src/pages/app/organizers/%5B...workspace%5D.astro)
