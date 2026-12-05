import { randomUUID } from "node:crypto";
import { sql, type Kysely, type Selectable } from "kysely";
import { listAdminOrganizerMembershipsData } from "../../data/auth/list-admin-organizer-memberships.js";
import type { DB, Organizers } from "../../db/types.js";
import { startOrganizerCheckout } from "./checkout.js";
import { reconcilePendingCheckout } from "./fulfill-xendit-webhook.js";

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
      "owner.activated_at",
    ]);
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

    if (onboarding)
      return onboarding.plan_code || onboarding.activated_at
        ? null
        : onboarding.id;

    const [existing] = await listAdminOrganizerMembershipsData(trx, userId);

    if (existing) return null;

    const id = randomUUID();
    await trx
      .insertInto("organizers")
      .values({ id, slug: `starter-${id}`, name: "Starter workspace" })
      .execute();
    await trx
      .insertInto("organizer_memberships")
      .values({ user_id: userId, organizer_id: id, role: "owner" })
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
