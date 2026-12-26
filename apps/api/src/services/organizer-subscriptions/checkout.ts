import { subscriptionExpired } from "../../data/organizer-subscriptions/subscription-expiry.js";
import type { Kysely, Selectable } from "kysely";
import type { DB, OrganizerSubscriptionPayments } from "../../db/types.js";
import { reconcilePendingCheckout } from "./fulfill-xendit-webhook.js";
import { starterPlan } from "./plans.js";
import {
  createXenditSession,
  getXenditSession,
  XenditRequestError,
} from "./xendit.js";

export function checkoutLink(
  payment: Pick<
    Selectable<OrganizerSubscriptionPayments>,
    "id" | "status" | "checkout_url" | "checkout_expires_at"
  >,
) {
  if (
    payment.status !== "pending" ||
    !payment.checkout_url ||
    payment.checkout_expires_at.getTime() <= Date.now()
  )
    return null;

  return {
    paymentId: payment.id,
    checkoutUrl: payment.checkout_url,
    expiresAt: payment.checkout_expires_at.toISOString(),
  };
}

export async function readOrganizerSubscription(
  db: Kysely<DB>,
  organizerId: string,
) {
  await reconcilePendingCheckout(db, organizerId);

  const subscription = await db
    .selectFrom("organizer_subscriptions")
    .select([
      "plan_code",
      "expires_at",
      subscriptionExpired("organizer_subscriptions.organizer_id").as("expired"),
    ])
    .where("organizer_id", "=", organizerId)
    .executeTakeFirst();

  return {
    planCode: subscription?.plan_code ?? null,
    expiresAt: subscription?.expires_at?.toISOString() ?? null,
    active: Boolean(subscription?.expires_at && !subscription.expired),
  };
}

export async function startOrganizerCheckout(
  db: Kysely<DB>,
  organizerId: string,
  purpose: "renewal" | "onboarding" = "renewal",
) {
  // Commit the reference before sending a create request. Callbacks can
  // reconcile by that reference even if the response is lost.
  const reservation = await db.transaction().execute(async (trx) => {
    await trx
      .insertInto("organizer_subscriptions")
      .values({ organizer_id: organizerId })
      .onConflict((conflict) => conflict.column("organizer_id").doNothing())
      .execute();

    const subscription = await trx
      .selectFrom("organizer_subscriptions")
      .select(["id", "plan_code"])
      .where("organizer_id", "=", organizerId)
      .forUpdate()
      .executeTakeFirstOrThrow();

    if (purpose === "onboarding" && subscription.plan_code)
      return { kind: "processing" } as const;

    const pending = await trx
      .selectFrom("organizer_subscription_payments")
      .selectAll()
      .where("subscription_id", "=", subscription.id)
      .where("status", "=", "pending")
      .executeTakeFirst();

    if (pending) {
      let closed: "expired" | "canceled" | undefined;

      if (pending.xendit_session_id) {
        const session = await getXenditSession(pending.xendit_session_id);

        if (
          session.reference_id !== pending.id ||
          session.payment_session_id !== pending.xendit_session_id ||
          session.business_id !== pending.xendit_business_id ||
          session.amount !== pending.amount_centavos / 100 ||
          session.currency !== pending.currency
        )
          throw new Error("Xendit session did not match the payment");

        if (session.status === "COMPLETED")
          return { kind: "processing" } as const;

        if (session.status === "ACTIVE")
          return { kind: "reuse", payment: pending } as const;

        closed = session.status === "CANCELED" ? "canceled" : "expired";
      } else if (pending.checkout_expires_at.getTime() <= Date.now()) {
        return { kind: "processing" } as const;
      }

      if (!closed) return { kind: "wait", payment: pending } as const;

      await trx
        .updateTable("organizer_subscription_payments")
        .set({ status: closed })
        .where("id", "=", pending.id)
        .execute();
    }

    const payment = await trx
      .insertInto("organizer_subscription_payments")
      .values({
        plan_code: starterPlan.code,
        amount_centavos: starterPlan.amountMinor,
        currency: starterPlan.currency,
        subscription_id: subscription.id,
        status: "pending",
        checkout_expires_at: new Date(Date.now() + 30 * 60_000),
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    return { kind: "create", payment } as const;
  });

  if (reservation.kind === "processing") return null;

  const { payment } = reservation;

  if (reservation.kind === "reuse") return checkoutLink(payment);

  if (reservation.kind === "wait") {
    const deadline = Date.now() + 8_500;

    // One caller creates the session. Concurrent callers can reuse its link
    // once published. An ambiguous create can still produce a provider session,
    // so only provider confirmation can close the reservation.
    while (Date.now() < deadline) {
      const current = await db
        .selectFrom("organizer_subscription_payments")
        .selectAll()
        .where("id", "=", payment.id)
        .executeTakeFirstOrThrow();

      if (current.checkout_url || current.status !== "pending")
        return checkoutLink(current);

      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    return null;
  }

  let session;

  try {
    session = await createXenditSession(
      payment,
      purpose === "onboarding"
        ? `/app/organizers?setup=1&organizerId=${encodeURIComponent(organizerId)}&return=payment`
        : `/app/organizers/${encodeURIComponent(organizerId)}/billing`,
    );
  } catch (error) {
    if (
      error instanceof XenditRequestError &&
      [400, 401, 403, 404, 422].includes(error.status)
    ) {
      await db
        .updateTable("organizer_subscription_payments")
        .set({ status: "canceled" })
        .where("id", "=", payment.id)
        .where("status", "=", "pending")
        .execute();
    }

    throw error;
  }

  if (
    session.reference_id !== payment.id ||
    session.amount !== payment.amount_centavos / 100 ||
    session.currency !== payment.currency ||
    session.status !== "ACTIVE" ||
    !session.payment_link_url
  )
    throw new Error("Xendit did not return a usable checkout");

  const saved = await db.transaction().execute(async (trx) => {
    await trx
      .selectFrom("organizer_subscriptions")
      .select("id")
      .where("id", "=", payment.subscription_id)
      .forUpdate()
      .executeTakeFirstOrThrow();

    return trx
      .updateTable("organizer_subscription_payments")
      .set({
        xendit_session_id: session.payment_session_id,
        xendit_business_id: session.business_id,
        checkout_url: session.payment_link_url,
        checkout_expires_at: session.expires_at,
      })
      .where("id", "=", payment.id)
      .where("status", "=", "pending")
      .returningAll()
      .executeTakeFirst();
  });

  return saved ? checkoutLink(saved) : null;
}
