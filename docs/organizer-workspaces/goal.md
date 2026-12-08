# Organizer sign-in and workspace creation

## Goal

Use one SALIKHA account to book events and manage businesses. Save each new business as a private draft. Unlock the same workspace after its first subscription payment is verified.

## User flow

1. **Sign in.** On `/login`, switch between **Customer** and **Organizer** above the shared sign-in form. Customer sign-in opens My Events or returns the customer to the inquiry they were working on. Organizer sign-in opens the workspace picker at `/app/organizers`.
2. **Choose a business.** Open an existing workspace or select **Create Another Workspace**. If the account manages none, show **Register as Organizer** and **Continue as Customer**. Both creation buttons open the setup dialog inside `/app/organizers`. If a draft already exists, show **Finish Setup** to reopen the dialog for that draft.
3. **Save the business details.** Ask for the business name and suggest an editable storefront URL. For example, **Luna Events** suggests `/o/luna-events`. Check that the address is available and save the draft with that unique address.
4. **Choose a plan and pay.** Show the available plans, price, and term. When the user continues to Xendit, save the selected plan on the payment attempt. Offer **Resume Payment** for an open checkout or **Check Payment** while confirmation is pending.
5. **Open the workspace.** After the server verifies the first payment, open `/app/organizers/{id}` for the same business. The owner can now manage it. Storefront publishing remains a separate action.

## Feature rules

- The picker lists businesses where the account is an admin or an activated owner. Show the draft separately as a setup action. Customers keep access to their own inquiries.
- Only the draft owner can resume setup and pay. The server blocks organizer operations and the public storefront before payment, including direct requests to a saved URL.
- Keep one unfinished workspace per user and one pending payment per business. Both limits already have database constraints. Reuse an open checkout. Start a new attempt once the provider confirms the previous attempt ended unpaid.
- Each business has its own subscription. The server supplies the available plans and prices. Using an existing workspace opens it directly.

## How the existing tables support the flow

The current schema already supports this flow. Saving the business details creates the draft, owner membership, and empty subscription in one database transaction. The first payment can use the existing `subscription_id` from the start. This plan requires zero new tables or columns. [Current schema](../../apps/api/prisma/schema.prisma)

| Existing table | What it records |
| --- | --- |
| `organizers` | The draft’s name and unique slug. `published_at = NULL` keeps the storefront private. |
| `organizer_memberships` | The account as `owner`, with `activated_at = NULL` until the first payment is verified. This field determines whether the owner has management access. |
| `organizer_subscriptions` | The business’s paid plan and its expiry. Set `plan_code` and `expires_at` only after verified payment. |
| `organizer_subscription_payments` | The plan selected at checkout, its price, currency, provider reference, and payment status. The row links to the subscription and keeps the original price for that attempt. |

### Example with Luna Events

| Step | Payment attempt | Subscription |
| --- | --- | --- |
| Save draft | No attempt yet | `plan_code = NULL`, `expires_at = NULL` |
| Open checkout for Starter | `plan_code = starter`, `status = pending` | `plan_code = NULL`, `expires_at = NULL` |
| Server verifies payment | `status = paid` | `plan_code = starter`, `expires_at` set |

The payment row answers whether the checkout was paid. The subscription expiry answers whether the paid plan is current.

## Implementation order

1. Add the two sign-in choices and the workspace picker actions. Keep existing customer inquiry links and tenant access working.
2. Move draft creation from the start of checkout to the action that saves the business details. Let existing organizers use the same setup. Enforce the draft’s access rules on the server. [Current onboarding](../../apps/api/src/services/organizer-subscriptions/onboarding.ts)
3. Reuse Xendit checkout and its payment verification. Once verified, record the paid attempt, set the subscription plan and expiry, and activate the owner in one transaction. Apply repeated confirmations once. [Current payment confirmation](../../apps/api/src/services/organizer-subscriptions/fulfill-xendit-webhook.ts)

## Acceptance checks

- A customer can return to an inquiry. Choosing Organizer without a workspace offers registration. Inquiry-only access never grants management access.
- An organizer can open only businesses they manage and use the same setup to add another. Existing workspaces and in-progress checkouts carry forward.
- Saving details creates one private draft with a unique address. The owner can finish setup and pay. Direct management and storefront requests are denied before activation.
- Interrupted payment can be resumed without another open checkout. A canceled or expired attempt leaves the workspace locked and can be retried.
- Verified payment unlocks the original draft once. A repeated or delayed confirmation leaves the same business, owner, and subscription in place.
