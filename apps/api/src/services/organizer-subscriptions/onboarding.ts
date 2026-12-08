import { sql, type Kysely, type Selectable } from "kysely";
import { listAdminOrganizerMembershipsData } from "../../data/auth/list-admin-organizer-memberships.js";
import type { DB, Organizers } from "../../db/types.js";
import { checkoutLink, startOrganizerCheckout } from "./checkout.js";
import { reconcilePendingCheckout } from "./fulfill-xendit-webhook.js";
import { starterPlan } from "./plans.js";
import { isXenditCheckoutConfigured } from "./xendit.js";

type OrganizerSummary = Pick<Selectable<Organizers>, "id" | "slug" | "name">;

type OnboardingStatus =
  | { status: "ready" | "pending"; organizer: null }
  | { status: "setup" | "complete"; organizer: OrganizerSummary };

const summary = ({ id, slug, name }: OrganizerSummary) => ({ id, slug, name });

function ownerMemberships(db: Kysely<DB>, userId: string) {
  return db
    .selectFrom("organizer_memberships as owner")
    .where("owner.user_id", "=", userId)
    .where("owner.role", "=", "owner")
    .orderBy(sql`owner.activated_at ASC NULLS FIRST`)
    .orderBy("owner.created_at")
    .orderBy("owner.organizer_id");
}

function findOnboarding(db: Kysely<DB>, userId: string) {
  return ownerMemberships(db, userId)
    .innerJoin("organizers as organizer", "organizer.id", "owner.organizer_id")
    .leftJoin(
      "organizer_subscriptions as subscription",
      "subscription.organizer_id",
      "organizer.id",
    )
    .leftJoin("organizer_subscription_payments as payment", (join) =>
      join
        .onRef("payment.subscription_id", "=", "subscription.id")
        .on("payment.status", "=", "pending"),
    )
    .select([
      "organizer.id",
      "organizer.slug",
      "organizer.name",
      "organizer.business_named_at",
      "organizer.published_at",
      "subscription.plan_code",
      "payment.id as pending_payment_id",
      "payment.checkout_url",
      "payment.checkout_expires_at",
      "owner.activated_at",
    ]);
}

function readCheckout(onboarding: {
  pending_payment_id: string | null;
  checkout_url: string | null;
  checkout_expires_at: Date | null;
}) {
  return onboarding.pending_payment_id && onboarding.checkout_expires_at
    ? checkoutLink({
        id: onboarding.pending_payment_id,
        status: "pending",
        checkout_url: onboarding.checkout_url,
        checkout_expires_at: onboarding.checkout_expires_at,
      })
    : null;
}

export async function readOrganizerDraft(
  db: Kysely<DB>,
  userId: string,
  organizerId?: string,
  checkPayment = false,
) {
  const owned = findOnboarding(db, userId);
  let onboarding = await (
    organizerId
      ? owned.where("organizer.id", "=", organizerId)
      : owned.where("owner.activated_at", "is", null)
  ).executeTakeFirst();

  if (!onboarding && !organizerId && checkPayment) {
    // Only legacy attempts could begin before the owner saved business details.
    onboarding = await owned
      .where("owner.activated_at", "is not", null)
      .where("subscription.plan_code", "is not", null)
      .where((eb) =>
        eb.or([
          eb("organizer.slug", "=", sql<string>`'starter-' || organizer.id`),
          eb.exists(
            eb
              .selectFrom("organizer_subscription_payments as legacy")
              .select("legacy.id")
              .whereRef("legacy.subscription_id", "=", "subscription.id")
              .whereRef(
                "legacy.created_at",
                "<",
                "organizer.business_named_at",
              ),
          ),
        ]),
      )
      .executeTakeFirst();
  }

  if (!onboarding && organizerId) return null;

  let processingPaymentId: string | undefined;

  if (
    checkPayment &&
    onboarding?.pending_payment_id &&
    !onboarding.activated_at
  ) {
    processingPaymentId = await reconcilePendingCheckout(db, onboarding.id);
    onboarding = await owned
      .where("organizer.id", "=", onboarding.id)
      .executeTakeFirst();

    if (!onboarding && organizerId) return null;
  }

  const needsDetails =
    !onboarding?.business_named_at && !onboarding?.published_at;
  const checkout =
    onboarding &&
    !onboarding.activated_at &&
    onboarding.pending_payment_id !== processingPaymentId
      ? readCheckout(onboarding)
      : null;

  let status: "details" | "ready" | "open" | "processing" | "active";

  if (onboarding?.activated_at) status = "active";
  else if (checkout) status = "open";
  else if (onboarding?.pending_payment_id || onboarding?.plan_code)
    status = "processing";
  else status = needsDetails ? "details" : "ready";

  return {
    organizer: onboarding ? summary(onboarding) : null,
    status,
    needsDetails,
    plans: [starterPlan],
    checkout,
  };
}

export async function saveOrganizerDraft(
  db: Kysely<DB>,
  userId: string,
  details: { name: string; slug: string },
) {
  try {
    return await db.transaction().execute(async (trx) => {
      // There may be no draft to lock yet. Serialize saves for this account.
      const user = await trx
        .selectFrom("users")
        .select("role")
        .where("id", "=", userId)
        .forNoKeyUpdate()
        .executeTakeFirst();

      if (!user || user.role === "super_admin")
        return { kind: "forbidden" } as const;

      const draft = await ownerMemberships(trx, userId)
        .where("owner.activated_at", "is", null)
        .select("owner.organizer_id")
        .forUpdate()
        .executeTakeFirst();

      const organizer = draft
        ? await trx
            .updateTable("organizers")
            .set({
              ...details,
              business_named_at: sql<Date>`coalesce(business_named_at, clock_timestamp())`,
            })
            .where("id", "=", draft.organizer_id)
            .returning(["id", "name", "slug"])
            .executeTakeFirstOrThrow()
        : await trx
            .insertInto("organizers")
            .values({
              ...details,
              business_named_at: sql<Date>`clock_timestamp()`,
            })
            .returning(["id", "name", "slug"])
            .executeTakeFirstOrThrow();

      if (!draft)
        await trx
          .insertInto("organizer_memberships")
          .values({
            user_id: userId,
            organizer_id: organizer.id,
            role: "owner",
          })
          .execute();

      await trx
        .insertInto("organizer_subscriptions")
        .values({ organizer_id: organizer.id })
        .onConflict((conflict) => conflict.column("organizer_id").doNothing())
        .execute();

      return { kind: "saved", organizer } as const;
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error &&
      "constraint" in error &&
      error.constraint === "organizers_slug_key"
    )
      return { kind: "slug_taken" } as const;

    throw error;
  }
}

export async function readOrganizerOnboarding(
  db: Kysely<DB>,
  userId: string,
): Promise<OnboardingStatus | null> {
  let onboarding = await findOnboarding(db, userId).executeTakeFirst();

  if (!onboarding) {
    const [existing] = await listAdminOrganizerMembershipsData(db, userId);

    return existing
      ? { status: "complete", organizer: summary(existing) }
      : { status: "ready", organizer: null };
  }

  if (!onboarding.plan_code && onboarding.pending_payment_id) {
    await reconcilePendingCheckout(db, onboarding.id);
    onboarding = await findOnboarding(db, userId)
      .where("organizer.id", "=", onboarding.id)
      .executeTakeFirst();

    if (!onboarding) return null;
  }

  if (!onboarding.activated_at) {
    if (onboarding.plan_code) return null;

    return {
      status: onboarding.pending_payment_id ? "pending" : "ready",
      organizer: null,
    };
  }

  return {
    status:
      onboarding.business_named_at || onboarding.published_at
        ? "complete"
        : "setup",
    organizer: summary(onboarding),
  };
}

export async function startOrganizerOnboardingCheckout(
  db: Kysely<DB>,
  userId: string,
  organizerId?: string,
) {
  const owned = findOnboarding(db, userId);
  const onboarding = await (
    organizerId
      ? owned.where("organizer.id", "=", organizerId)
      : owned.where("owner.activated_at", "is", null)
  ).executeTakeFirst();

  if (!onboarding && organizerId) return { kind: "not_found" } as const;

  if (!onboarding || onboarding.plan_code || onboarding.activated_at)
    return { kind: "processing" } as const;

  const canStart = organizerId && onboarding.business_named_at;

  if (canStart && !isXenditCheckoutConfigured())
    return { kind: "unavailable" } as const;

  // Existing browsers may resume their Starter session with no request body.
  // A placeholder can resume its old link, but must save details to retry.
  const checkout = canStart
    ? await startOrganizerCheckout(db, onboarding.id, "onboarding")
    : (await readOrganizerDraft(db, userId, onboarding.id, true))?.checkout;

  return checkout
    ? ({ kind: "checkout", checkout } as const)
    : ({ kind: "processing" } as const);
}

export async function nameOrganizerBusiness(
  db: Kysely<DB>,
  userId: string,
  name: string,
  organizerId?: string,
) {
  return db.transaction().execute(async (trx) => {
    const memberships = ownerMemberships(trx, userId);
    const selected = organizerId
      ? memberships.where("owner.organizer_id", "=", organizerId)
      : memberships;
    const link = await selected
      .select("owner.organizer_id")
      .forUpdate()
      .executeTakeFirst();

    if (!link) return null;

    const onboarding = await findOnboarding(trx, userId)
      .where("organizer.id", "=", link.organizer_id)
      .executeTakeFirstOrThrow();

    if (!onboarding.activated_at) return null;

    if (onboarding.business_named_at || onboarding.published_at)
      return summary(onboarding);

    await trx
      .updateTable("organizers")
      .set({ name, business_named_at: new Date() })
      .where("id", "=", onboarding.id)
      .execute();

    return summary({ ...onboarding, name });
  });
}
