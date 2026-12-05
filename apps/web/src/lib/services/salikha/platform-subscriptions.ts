import type { PlatformSubscription } from "../../data/salikha/platform";

const day = 24 * 60 * 60 * 1000;

export function platformSubscriptionStatus(
  { planCode, expiresAt }: PlatformSubscription,
  asOf: number,
) {
  if (!planCode) return "unassigned";

  if (!expiresAt) return "no-expiry";

  const remaining = Date.parse(expiresAt) - asOf;

  if (remaining <= 0) return "expired";

  if (remaining <= 7 * day) return "within-7";

  if (remaining <= 30 * day) return "within-30";

  return "active";
}

export type PlatformSubscriptionStatus = ReturnType<
  typeof platformSubscriptionStatus
>;

export type PlatformSubscriptionRow = PlatformSubscription & {
  status: PlatformSubscriptionStatus;
};

export function matchesSubscriptionFilter(
  { status }: PlatformSubscriptionRow,
  filter: string,
) {
  return (
    filter === "all" ||
    filter === status ||
    (filter === "within-30" && status === "within-7")
  );
}
