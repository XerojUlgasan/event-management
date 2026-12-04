import { sql, type Kysely, type Selectable } from "kysely";
import { z } from "zod";
import type { DB, OrganizerSubscriptions } from "../../db/types.js";
import { reconcileOrganizerSubscription } from "../paymongo-webhooks/reconcile.js";
import {
  createMayaMethod,
  createTestCustomer,
  getTestPlanId,
  hasPayMongoTestKey,
  intentResource,
  invoiceStatuses,
  monthlyTier,
  PayMongoError,
  payMongoRequest,
  readPayMongoResource,
  subscriptionResource,
  subscriptionStatuses,
  validateTestPlan,
} from "./paymongo.js";

type Subscription = Selectable<OrganizerSubscriptions>;

type ProviderSubscription = z.infer<typeof subscriptionResource>;

type BillingContact = { displayName: string | null; email: string };

export class BillingError extends Error {
  constructor(
    message: string,
    readonly status: 409 | 503,
  ) {
    super(message);
  }
}

function isClosed(status: string) {
  return status === "cancelled" || status === "incomplete_cancelled";
}

function organizerSubscriptions(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom("organizer_subscriptions")
    .selectAll()
    .where("organizer_id", "=", organizerId)
    .where("livemode", "=", false);
}

function latestSubscription(db: Kysely<DB>, organizerId: string) {
  return organizerSubscriptions(db, organizerId)
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .limit(1);
}

function assertSubscriptionIdentity(
  local: Subscription,
  remote: ProviderSubscription,
) {
  if (
    remote.attributes.customer_id !== local.paymongo_customer_id ||
    remote.attributes.plan.id !== local.paymongo_plan_id ||
    (local.paymongo_subscription_id &&
      remote.id !== local.paymongo_subscription_id)
  ) {
    throw new PayMongoError();
  }
}

async function linkProviderSubscription(
  db: Kysely<DB>,
  local: Subscription,
  remote: ProviderSubscription,
) {
  assertSubscriptionIdentity(local, remote);
  await db
    .updateTable("organizer_subscriptions")
    .set({ paymongo_subscription_id: remote.id, updated_at: new Date() })
    .where("id", "=", local.id)
    .where((eb) =>
      eb.or([
        eb("paymongo_subscription_id", "is", null),
        eb("paymongo_subscription_id", "=", remote.id),
      ]),
    )
    .returning("paymongo_subscription_id")
    .executeTakeFirstOrThrow();

  return remote.id;
}

const subscriptionList = z.object({
  data: z.array(subscriptionResource).max(2),
  has_more: z.boolean().optional(),
});

async function recoverSubscription(db: Kysely<DB>, local: Subscription) {
  if (local.paymongo_subscription_id) return local.paymongo_subscription_id;

  if (!local.paymongo_customer_id || !local.creation_requested_at) return null;

  // Each signup owns its own customer record, so this lookup cannot attach an earlier signup.
  const search = new URLSearchParams({
    customer_id: local.paymongo_customer_id,
    limit: "2",
  });
  const result = subscriptionList.safeParse(
    await payMongoRequest(`/subscriptions?${search}`),
  );

  if (!result.success || result.data.has_more || result.data.data.length > 1) {
    throw new PayMongoError();
  }

  const [remote] = result.data.data;

  return remote ? linkProviderSubscription(db, local, remote) : null;
}

async function claimCheckout(
  db: Kysely<DB>,
  organizerId: string,
  planId: string,
  contact: BillingContact,
) {
  return db.transaction().execute(async (trx) => {
    await trx
      .selectFrom("organizers")
      .select("id")
      .where("id", "=", organizerId)
      .forUpdate()
      .executeTakeFirstOrThrow();

    let local = await latestSubscription(trx, organizerId)
      .forUpdate()
      .executeTakeFirst();

    if (!local || isClosed(local.status)) {
      local = await trx
        .insertInto("organizer_subscriptions")
        .values({
          organizer_id: organizerId,
          tier_key: monthlyTier.key,
          paymongo_plan_id: planId,
          livemode: false,
          amount_centavos: monthlyTier.amountCentavos,
          currency: monthlyTier.currency,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
    }

    if (
      local.status !== "incomplete" ||
      local.paymongo_subscription_id ||
      local.creation_requested_at
    ) {
      return { local, create: false };
    }

    const customerId =
      local.paymongo_customer_id ??
      (await createTestCustomer(contact.displayName, contact.email));
    local = await trx
      .updateTable("organizer_subscriptions")
      .set({
        paymongo_customer_id: customerId,
        creation_requested_at: new Date(),
        updated_at: new Date(),
      })
      .where("id", "=", local.id)
      .returningAll()
      .executeTakeFirstOrThrow();

    return { local, create: true };
  });
}

async function createSubscription(
  db: Kysely<DB>,
  local: Subscription,
  newAttempt: boolean,
) {
  let body: unknown;

  try {
    body = await payMongoRequest(
      "/subscriptions",
      "POST",
      {
        customer_id: local.paymongo_customer_id,
        plan_id: local.paymongo_plan_id,
      },
      local.id,
    );
  } catch (error) {
    // Explicit validation/auth failures reject the create. Timeouts, 5xx, and
    // unreadable success responses must first be reconciled by customer ID.
    if (
      newAttempt &&
      error instanceof PayMongoError &&
      [400, 401, 403, 404, 422].includes(error.status ?? 0)
    ) {
      await db
        .updateTable("organizer_subscriptions")
        .set({ creation_requested_at: null })
        .where("id", "=", local.id)
        .where("paymongo_subscription_id", "is", null)
        .execute();
    }

    throw error;
  }

  return linkProviderSubscription(
    db,
    local,
    readPayMongoResource(subscriptionResource, body),
  );
}

async function resolveCheckoutSubscription(
  db: Kysely<DB>,
  local: Subscription,
  create: boolean,
) {
  if (create) return createSubscription(db, local, true);

  const linked = await recoverSubscription(db, local);

  if (linked || !local.creation_requested_at) return linked;

  const elapsed = Date.now() - local.creation_requested_at.getTime();

  if (elapsed < 5_000) return null;

  // PayMongo retains idempotency keys for 24 hours. Keep a margin for the
  // original request and clock skew; continue looking up unresolved attempts.
  if (elapsed >= 23 * 60 * 60 * 1_000) {
    throw new BillingError(
      "PayMongo could not confirm the original checkout. Ask the workspace operator to check the subscription before continuing.",
      409,
    );
  }

  return createSubscription(db, local, false);
}

async function retrieveProviderSubscription(
  local: Subscription,
  providerId: string,
) {
  const remote = readPayMongoResource(
    subscriptionResource,
    await payMongoRequest(`/subscriptions/${providerId}`),
  );
  assertSubscriptionIdentity(local, remote);

  if (remote.id !== providerId) throw new PayMongoError();

  return remote;
}

export async function startOrganizerCheckout(
  db: Kysely<DB>,
  organizerId: string,
  contact: BillingContact,
  returnUrl: string,
) {
  const planId = getTestPlanId();

  if (!planId)
    throw new BillingError(
      "Test billing requires the PayMongo test account, monthly plan, and webhook signing configuration.",
      503,
    );

  const current = await latestSubscription(db, organizerId).executeTakeFirst();

  if (current && !isClosed(current.status) && current.status !== "incomplete")
    return { redirectUrl: null };

  // Validate the provider configuration before reserving an organizer signup.
  try {
    await validateTestPlan(
      current && !isClosed(current.status) ? current.paymongo_plan_id : planId,
    );
  } catch (error) {
    if (
      error instanceof PayMongoError &&
      [403, 404].includes(error.status ?? 0)
    ) {
      throw new BillingError(
        "The PayMongo test account or monthly plan is unavailable. Ask the workspace operator to check the configuration.",
        503,
      );
    }

    throw error;
  }

  const { local, create } = await claimCheckout(
    db,
    organizerId,
    planId,
    contact,
  );

  if (local.status !== "incomplete") return { redirectUrl: null };

  const providerId = await resolveCheckoutSubscription(db, local, create);

  if (!providerId) return { redirectUrl: null };

  return db.transaction().execute(async (trx) => {
    const row = await organizerSubscriptions(trx, organizerId)
      .where("id", "=", local.id)
      .forUpdate()
      .executeTakeFirstOrThrow();

    if (row.status !== "incomplete") return { redirectUrl: null };

    const remote = await retrieveProviderSubscription(row, providerId);

    if (remote.attributes.status !== "incomplete") return { redirectUrl: null };

    const invoice = remote.attributes.latest_invoice;

    if (
      invoice?.amount !== row.amount_centavos ||
      invoice.currency !== row.currency ||
      !invoice.payment_intent
    ) {
      throw new PayMongoError();
    }

    const expectedIntentId = invoice.payment_intent.id;

    const validateIntent = (body: unknown) => {
      const intent = readPayMongoResource(intentResource, body);
      const { amount, currency, payment_method_allowed } = intent.attributes;

      if (
        intent.id !== expectedIntentId ||
        amount !== row.amount_centavos ||
        currency !== row.currency
      ) {
        throw new PayMongoError();
      }

      if (!payment_method_allowed.includes("paymaya")) {
        throw new BillingError(
          "Maya subscriptions are unavailable for this PayMongo test account.",
          503,
        );
      }

      return intent;
    };

    const path = `/payment_intents/${expectedIntentId}`;
    let intent = validateIntent(await payMongoRequest(path));

    if (intent.attributes.status === "awaiting_payment_method") {
      const methodId = await createMayaMethod(
        contact.displayName,
        contact.email,
      );
      intent = validateIntent(
        await payMongoRequest(`${path}/attach`, "POST", {
          payment_method: methodId,
          return_url: returnUrl,
        }),
      );
    }

    return {
      redirectUrl:
        intent.attributes.status === "awaiting_next_action"
          ? (intent.attributes.next_action?.redirect.url ?? null)
          : null,
    };
  });
}

export async function getOrganizerBilling(db: Kysely<DB>, organizerId: string) {
  const current = await latestSubscription(db, organizerId).executeTakeFirst();

  if (current && hasPayMongoTestKey()) {
    try {
      if (await recoverSubscription(db, current))
        await reconcileOrganizerSubscription(db, current.id);
    } catch {
      // The last verified billing state remains available during a provider outage.
      console.warn("PayMongo organizer reconciliation did not complete");
    }
  }

  const subscription = await latestSubscription(db, organizerId)
    .select([
      sql<string | null>`current_period_start::text`.as("periodStart"),
      sql<string | null>`current_period_end::text`.as("periodEnd"),
    ])
    .executeTakeFirst();
  const invoices = await db
    .selectFrom("organizer_payments as payment")
    .innerJoin(
      "organizer_subscriptions as subscription",
      "subscription.id",
      "payment.subscription_id",
    )
    .select([
      "payment.id",
      "payment.amount_centavos",
      "payment.currency",
      "payment.status",
      "payment.paid_at",
      sql<string | null>`payment.due_date::text`.as("dueDate"),
    ])
    .where("subscription.organizer_id", "=", organizerId)
    .where("subscription.livemode", "=", false)
    .orderBy(sql`payment.due_date desc nulls last`)
    .orderBy("payment.created_at", "desc")
    .orderBy("payment.id", "desc")
    .execute();

  return {
    tier: monthlyTier,
    checkoutAvailable: getTestPlanId() !== null,
    subscription: subscription
      ? {
          id: subscription.id,
          status: z.enum(subscriptionStatuses).parse(subscription.status),
          currentPeriodStart: subscription.periodStart,
          currentPeriodEnd: subscription.periodEnd,
        }
      : null,
    invoices: invoices.map((invoice) => ({
      id: invoice.id,
      amountCentavos: invoice.amount_centavos,
      currency: z.literal("PHP").parse(invoice.currency),
      status: z.enum(invoiceStatuses).parse(invoice.status),
      dueDate: invoice.dueDate,
      paidAt: invoice.paid_at?.toISOString() ?? null,
    })),
  };
}

export async function cancelOrganizerSubscription(
  db: Kysely<DB>,
  organizerId: string,
  subscriptionId: string,
) {
  const selected = await organizerSubscriptions(db, organizerId)
    .where("id", "=", subscriptionId)
    .executeTakeFirst();

  if (!selected)
    throw new BillingError(
      "The selected organizer subscription is unavailable.",
      409,
    );

  if (selected.paymongo_subscription_id && !isClosed(selected.status)) {
    // PayMongo may clear the next schedule on cancellation. Save any verifiable
    // paid period first so the dates remain available in the organizer's history.
    await reconcileOrganizerSubscription(db, selected.id).catch(() => {
      console.warn("PayMongo pre-cancellation reconciliation did not complete");
    });
  }

  await db.transaction().execute(async (trx) => {
    const local = await organizerSubscriptions(trx, organizerId)
      .where("id", "=", subscriptionId)
      .forUpdate()
      .executeTakeFirst();

    if (!local)
      throw new BillingError(
        "The selected organizer subscription is unavailable.",
        409,
      );

    if (isClosed(local.status)) return;

    const providerId = await recoverSubscription(trx, local);

    if (!providerId)
      throw new BillingError(
        "PayMongo has not confirmed this checkout yet. Refresh billing and try again.",
        409,
      );

    let remote = await retrieveProviderSubscription(local, providerId);

    if (!isClosed(remote.attributes.status)) {
      await payMongoRequest(`/subscriptions/${providerId}/cancel`, "POST", {
        cancellation_reason: "other",
      });
      remote = await retrieveProviderSubscription(local, providerId);
    }

    if (!isClosed(remote.attributes.status)) throw new PayMongoError();

    await trx
      .updateTable("organizer_subscriptions")
      .set({ status: remote.attributes.status, updated_at: new Date() })
      .where("id", "=", local.id)
      .execute();
  });

  return getOrganizerBilling(db, organizerId);
}
