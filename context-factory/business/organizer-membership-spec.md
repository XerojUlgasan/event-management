# SALIKHA organizer subscription payments

This specification covers monthly subscription payments for an existing SALIKHA organizer workspace. The initial implementation uses PayMongo test mode.

## Product decisions

An organizer business chooses a monthly PHP plan, authorizes payment, and can see its subscription status, billing period, and invoice history. This phase covers checkout, first payment, renewals, failed-payment recovery, and cancellation. AI token and storage usage, allowances, and overage policies are deferred to a later specification.

Define tiers in **server configuration** using a versioned tier key, display name, price in centavos, currency, billing interval, and PayMongo plan ID for the environment. Persist the selected key on the subscription. Tier names, prices, and launch tier count are product decisions. Test fixtures can supply a plan while those decisions are open.

## Try the monthly sample

Sign in as a saved organizer admin, open that organizer workspace, and choose **Billing**. The server offers one sample plan, `sample-monthly-v1`, at **₱499.50 per month**. The sample price is for testing. The billing view can display the plan before checkout is configured. The [server tier definition](../../apps/api/src/services/billing/paymongo.ts) owns the price in centavos and the interval.

1. Have the test merchant enabled for scheduled Maya subscriptions. In that merchant's test environment, create a scheduled plan with an amount of `49950`, currency `PHP`, interval `monthly`, and interval count `1`. Leave the cycle count open for ongoing renewals. [Account activation](https://docs.paymongo.com/docs/account-settings-account-capabilities#subscriptions) · [Create a plan](https://docs.paymongo.com/reference/create-a-plan)
2. Register the reachable HTTPS webhook endpoint for the events listed below. The Supabase Edge path is `/functions/v1/api/v1/webhooks/paymongo`. Configure `PAYMONGO_SECRET_KEY`, the endpoint's `PAYMONGO_WEBHOOK_SECRET`, and `PAYMONGO_MONTHLY_PLAN_ID` on the API server. Local Edge reads `apps/supabase/.env.functions`. The Node server reads `apps/api/.env`. Reload the relevant server after setting them. [API environment example](../../apps/api/.env.example)
3. Start checkout in Billing and authorize with Maya. On return, refresh Billing to read the verified status, period, and invoices. Cancellation preserves invoice history. Use the [test-cycle endpoint](https://docs.paymongo.com/reference/trigger-a-new-subscription-cycle) to exercise a renewal once the merchant has a test subscription.

For the local regression suite, export `DB_HOST`, `DB_PORT`, `DB_USER`, and `DB_PASSWORD` for a loopback PostgreSQL instance with pgvector and database-creation permission. Run `pnpm --filter @event-management/api test:organizer-billing`. The suite creates and removes its own database and uses a local HTTP provider fixture. Signed deliveries from the merchant require an enabled test account and registered endpoint.

## Starting point at `667063c6`

- The pnpm workspace uses Astro/React, a Hono API served in Node and Supabase Edge, Prisma migrations, and Kysely queries. The existing `organizer_memberships` table grants users access to businesses. The paid subscription belongs to the business identified by `organizers.id`. Check the signed-in actor's saved role, membership, and explicitly selected organizer for every organizer-facing billing request. Organizer onboarding and the Super Admin subscription screen currently use demo data. [Identity and roles](identity.md)
- The repository has the `paymongo_webhook_events` migration and generated types. A PayMongo receiver and billing processor still need implementation. The server configuration names are `PAYMONGO_SECRET_KEY` and `PAYMONGO_WEBHOOK_SECRET` in `apps/supabase/.env.functions`. The web configuration name is `PAYMONGO_PUBLIC_KEY` in `apps/web/.env`. Keep both secrets server-side. Merchant activation, webhook registration, migration deployment, and signed delivery need runtime verification. [Webhook migration](../../apps/api/prisma/migrations/20261204141756_add_paymongo_webhook_events/migration.sql)

## Billing records

| Table | One row represents | Core fields and constraints |
| --- | --- | --- |
| `organizer_subscriptions` | One organizer's subscription | `id`, `organizer_id`, `tier_key`, `status`, `current_period_start`, `current_period_end`, `paymongo_subscription_id`, `livemode`. Keep the provider customer reference for reconciliation. Enforce uniqueness of each provider subscription ID within its mode and serialize competing signups for a business. |
| `organizer_payments` | One invoice for one billing cycle | `id`, `subscription_id` (local foreign key), `livemode`, `paymongo_invoice_id`, optional `paymongo_payment_id`, `amount_centavos`, `currency`, invoice `status`, nullable `paid_at`. Enforce one row per `(livemode, paymongo_invoice_id)` and require the parent subscription's mode to match. Preserve the original invoice amount when tier prices change. |

## Billing and webhook lookup

Resolve the tier price and provider plan on the server. Create the subscription for the authorized organizer and complete the first invoice’s Payment Intent so the organizer can authorize the recurring payment method. PayMongo issues subsequent invoices and attempts collection on schedule. Reuse pending checkout attempts and reconcile an uncertain provider response before creating a replacement. Show awaiting confirmation on browser return until the server verifies a paid invoice for the expected subscription, mode, customer, amount, and currency. Record the paid billing period once. For PHP, `amount_centavos = 49950` displays as **₱499.50**. [PayMongo subscriptions](https://docs.paymongo.com/docs/payment-acceptance-subscriptions) · [Invoice fields](https://docs.paymongo.com/reference/invoice-resource)

Verify the signature against the original body using the endpoint's signing secret and expected mode. Persist the event durably before acknowledging it. Store the outer `data.id` (`evt_…`) in `paymongo_event_id`. Populate the webhook table's `resource_id` from **`data.attributes.data.id`**, the object the event describes. [Signature verification](https://docs.paymongo.com/docs/developer-tools-webhook-setup-management) · [PayMongo event payloads](https://docs.paymongo.com/docs/developer-tools-webhooks-events)

| Event | Webhook row's `resource_id` | Billing action |
| --- | --- | --- |
| `subscription.invoice.paid` | Invoice ID `inv_…` | Upsert the invoice and record its verified paid period. Inside the invoice payload, `data.attributes.data.attributes.resource_id` identifies the parent subscription (`subs_…`). |
| `subscription.invoice.payment_failed` | Invoice ID `inv_…` | Retain the failed attempt in event history. The invoice can stay open and later become paid. |
| `payment.paid` | Payment ID `pay_…` | Attach the optional transaction ID when its payment intent matches the invoice's payment intent. An amount match alone is insufficient. |
| `subscription.updated`, `subscription.past_due`, `subscription.unpaid` | Subscription ID `subs_…` | Update or reconcile the saved subscription status for display in the billing view. |

The unique `(livemode, dedupe_key)` index uses the provider event ID as the deduplication key for these events. The `(livemode, resource_id, received_at)` index supports history. To find an invoice's events, filter by the payment row's `livemode` and `paymongo_invoice_id` and sort by `received_at`. Multiple events can describe one invoice. Commit the invoice effects and processing marker atomically. Reconcile delayed, missing, or unmatched events against PayMongo before changing the saved invoice or subscription status.

```sql
SELECT paymongo_event_id, event_type, received_at
FROM paymongo_webhook_events
WHERE livemode = $1 AND resource_id = $2
ORDER BY received_at;
```

For this query, `$1` is the expected mode (`false` for test or `true` for live) and `$2` is the invoice ID. Restrict billing and webhook tables to server access. If processing runs asynchronously, verify that the deployed worker can finish a pending event after a restart. When pausing a pilot, keep processing and reconciling existing subscriptions because the provider can continue scheduled collections.

## Delivery and acceptance

1. **Prepare a test plan.** Confirm scheduled subscriptions are enabled on the merchant account for the chosen method. Map a test tier to its PayMongo test plan. Before taking live payments, approve the price, interval, and who can subscribe or cancel for the organizer.
2. **Prove checkout and history.** From an authorized organizer workspace, complete a test checkout through the running Edge API. Repeated submissions create one subscription. Returning to the browser before confirmation shows a pending state. After verified payment, reloading shows the saved tier, billing period, amount, and paid invoice. Another organizer cannot read or act on these records.
3. **Prove renewals and recovery.** A renewal produces a new invoice on the same subscription. Repeated delivery of one event has one effect. A failed attempt followed by a paid retry produces two distinct event IDs, one invoice row for that cycle, and one credited period. A late failure cannot reverse a settled invoice. Test lost webhook recovery, invalid signatures, amount mismatches, and test/live separation.
4. **Prove cancellation.** Submit a cancellation for the selected organizer, verify the provider result, and display the saved status and invoice history after reload. PayMongo cancellation stops future invoices and can leave an existing open invoice collectible. Agree on how to handle that invoice before enabling live cancellation. Decisions about restricting storefronts or existing event records belong to the broader membership roadmap. [PayMongo cancellation behavior](https://docs.paymongo.com/docs/payment-acceptance-subscriptions)
