import { randomUUID } from "node:crypto";
import type { Kysely, Selectable } from "kysely";
import { listAdminOrganizerMembershipsData } from "../../data/auth/list-admin-organizer-memberships.js";
import type { DB, Organizers } from "../../db/types.js";
import { startOrganizerCheckout } from "./checkout.js";
import { reconcilePendingCheckout } from "./fulfill-xendit-webhook.js";

type OrganizerSummary = Pick<Selectable<Organizers>, "id" | "slug" | "name">;

type OnboardingStatus =
  | { status: "ready" | "pending"; organizer: null }
  | { status: "setup" | "complete"; organizer: OrganizerSummary };

const summary = ({ id, slug, name }: OrganizerSummary) => ({ id, slug, name });

function findOnboarding(db: Kysely<DB>, userId: string) {
  return db
    .selectFrom("organizer_onboardings as onboarding")
    .innerJoin(
      "organizers as organizer",
      "organizer.id",
      "onboarding.organizer_id",
    )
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
    .leftJoin("organizer_memberships as membership", (join) =>
      join
        .onRef("membership.organizer_id", "=", "organizer.id")
        .onRef("membership.user_id", "=", "onboarding.user_id")
        .on("membership.role", "=", "admin"),
    )
    .select([
      "organizer.id",
      "organizer.slug",
      "organizer.name",
      "onboarding.business_named_at",
      "subscription.plan_code",
      "payment.id as pending_payment_id",
      "membership.user_id as admin_user_id",
    ])
    .where("onboarding.user_id", "=", userId);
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
    onboarding = await findOnboarding(db, userId).executeTakeFirst();

    if (!onboarding) return null;
  }

  if (!onboarding.plan_code)
    return {
      status: onboarding.pending_payment_id ? "pending" : "ready",
      organizer: null,
    };

  if (!onboarding.admin_user_id) return null;

  return {
    status: onboarding.business_named_at ? "complete" : "setup",
    organizer: summary(onboarding),
  };
}

export async function startOrganizerOnboardingCheckout(
  db: Kysely<DB>,
  userId: string,
) {
  const organizerId = await db.transaction().execute(async (trx) => {
    // Serialize first checkout requests before creating any organizer rows.
    const owner = await trx
      .selectFrom("users")
      .select("role")
      .where("id", "=", userId)
      .forNoKeyUpdate()
      .executeTakeFirst();

    if (!owner || owner.role === "super_admin") return null;

    const onboarding = await findOnboarding(trx, userId).executeTakeFirst();

    if (onboarding) return onboarding.plan_code ? null : onboarding.id;

    const [existing] = await listAdminOrganizerMembershipsData(trx, userId);

    if (existing) return null;

    const id = randomUUID();
    await trx
      .insertInto("organizers")
      .values({ id, slug: `starter-${id}`, name: "Starter workspace" })
      .execute();
    await trx
      .insertInto("organizer_onboardings")
      .values({ user_id: userId, organizer_id: id })
      .execute();

    return id;
  });

  if (!organizerId) return null;

  return startOrganizerCheckout(db, organizerId, "onboarding");
}

export async function nameOrganizerBusiness(
  db: Kysely<DB>,
  userId: string,
  name: string,
) {
  return db.transaction().execute(async (trx) => {
    const link = await trx
      .selectFrom("organizer_onboardings")
      .select("user_id")
      .where("user_id", "=", userId)
      .forUpdate()
      .executeTakeFirst();

    if (!link) return null;

    const onboarding = await findOnboarding(
      trx,
      userId,
    ).executeTakeFirstOrThrow();

    if (!onboarding?.plan_code || !onboarding.admin_user_id) return null;

    if (onboarding.business_named_at) return summary(onboarding);

    await trx
      .updateTable("organizers")
      .set({ name })
      .where("id", "=", onboarding.id)
      .execute();
    await trx
      .updateTable("organizer_onboardings")
      .set({ business_named_at: new Date() })
      .where("user_id", "=", userId)
      .execute();

    return summary({ ...onboarding, name });
  });
}
